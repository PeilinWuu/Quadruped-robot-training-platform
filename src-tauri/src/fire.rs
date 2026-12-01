//! Fixed local fire assets and an application-owned RGB inference worker.
use std::{fs,io::{BufRead,BufReader,Write},path::PathBuf,process::{Child,ChildStdin,ChildStdout,Command,Stdio},sync::{Arc,Mutex}};
use serde_json::{json,Value};
use tauri::{Manager,Runtime,UriSchemeContext,UriSchemeResponder,http::{Request,Response,StatusCode}};

const ROOT:&str="D:/interiorgs_data/houdini-gs/room-fire-v1/scene";
const PYTHON:&str="D:/interiorgs_data/fire-vision/.venv/Scripts/python.exe";
struct Worker { child:Child,input:ChildStdin,output:BufReader<ChildStdout> }
impl Drop for Worker {fn drop(&mut self){let _=self.child.kill();let _=self.child.wait();}}
#[derive(Clone,Default)]
pub struct FireState(Arc<Mutex<Option<Worker>>>);
impl FireState {pub fn shutdown(&self){if let Ok(mut worker)=self.0.lock(){*worker=None;}}}

fn asset_path(path:&str,resource:&std::path::Path)->Option<PathBuf>{
    match path {
        "/scene.sog"=>Some(PathBuf::from("D:/interiorgs_data/office_01/scene_yup.sog")),
        "/lighting-proxy.glb"=>Some(resource.join("resources/fire-runtime/lighting-proxy.glb")),
        "/room/damage.json"|"/room/damage-map.bin"|"/room/damage-fuel.bin"|"/room/solid-debug.json"=>Some(PathBuf::from(ROOT).join(path.strip_prefix("/room/")?)),
        "/room/volume-patches/metadata.json"=>Some(PathBuf::from(ROOT).join("volume-patches/metadata.json")),
        "/room/thermal/metadata.json"|"/room/thermal/frames.bin"=>Some(PathBuf::from(ROOT).join(path.strip_prefix("/room/")?)),
        _=>{let name=path.strip_prefix("/room/volume-patches/frame_")?.strip_suffix(".bin")?;
            if name.is_empty()||name.len()>6||!name.bytes().all(|b|b.is_ascii_digit()){return None;}
            Some(PathBuf::from(ROOT).join(format!("volume-patches/frame_{name}.bin")))}
    }
}
pub fn protocol<R:Runtime>(context:UriSchemeContext<'_,R>,request:Request<Vec<u8>>,responder:UriSchemeResponder){
    let resource=context.app_handle().path().resource_dir().unwrap_or_default();
    std::thread::spawn(move||{
        let origin=request.headers().get("Origin").and_then(|v|v.to_str().ok()).unwrap_or("");
        let allowed=["http://tauri.localhost","http://localhost:5173"].contains(&origin);
        let path=asset_path(request.uri().path(),&resource);
        let body=if allowed&&request.method()=="GET"&&request.uri().query().is_none(){path.and_then(|p|fs::read(p).ok())}else{None};
        let status=if body.is_some(){StatusCode::OK}else{StatusCode::NOT_FOUND};
        let content=if request.uri().path().ends_with(".json"){"application/json"}else{"application/octet-stream"};
        responder.respond(Response::builder().status(status).header("Content-Type",content).header("Access-Control-Allow-Origin",if allowed{origin}else{"null"}).header("Cache-Control","no-store").header("X-Content-Type-Options","nosniff").body(body.unwrap_or_default()).unwrap());
    });
}
#[tauri::command]
pub fn fire_assets_status()->Value {json!({"available":PathBuf::from(ROOT).join("volume-patches/metadata.json").is_file()&&PathBuf::from("D:/interiorgs_data/office_01/scene_yup.sog").is_file(),"inferenceAvailable":PathBuf::from(PYTHON).is_file(),"assetRoot":ROOT})}

#[tauri::command]
pub async fn fire_infer(app:tauri::AppHandle,state:tauri::State<'_,FireState>,rgb:String)->Result<Value,String>{
    if rgb.len()>2_000_000||!rgb.starts_with("data:image/jpeg;base64,"){return Err("Expected a bounded RGB JPEG".into());}
    let state=state.inner().clone();let resource=app.path().resource_dir().map_err(|e|e.to_string())?;
    tauri::async_runtime::spawn_blocking(move||{
        let mut guard=state.0.lock().map_err(|e|e.to_string())?;
        if guard.is_none(){
            let mut command=Command::new(PYTHON);
            command.arg("-u").arg(resource.join("resources/fire-runtime/infer_worker.py")).arg(resource.join("resources/fire-runtime/best.pt"))
                .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null());
            #[cfg(windows)] {use std::os::windows::process::CommandExt;command.creation_flags(0x08000000);}
            let mut child=command.spawn().map_err(|e|format!("无法启动本机 RGB 推理环境: {e}"))?;
            let input=child.stdin.take().ok_or("Worker stdin missing")?;
            let output=BufReader::new(child.stdout.take().ok_or("Worker stdout missing")?);
            *guard=Some(Worker{child,input,output});
        }
        let worker=guard.as_mut().unwrap();
        let result=(||{
            writeln!(worker.input,"{}",json!({"rgb":rgb})).map_err(|e|e.to_string())?;
            worker.input.flush().map_err(|e|e.to_string())?;
            let mut line=String::new();worker.output.read_line(&mut line).map_err(|e|e.to_string())?;
            let result:Value=serde_json::from_str(&line).map_err(|e|format!("RGB worker stopped or returned invalid data: {e}"))?;
            if let Some(error)=result.get("error"){return Err(error.to_string());}Ok(result)
        })();
        if result.is_err(){*guard=None;}result
    }).await.map_err(|e|e.to_string())?
}

#[cfg(test)] mod tests {use super::*;
 #[test]fn only_fixed_assets(){let p=std::path::Path::new("resources");assert!(asset_path("/room/volume-patches/frame_00012.bin",p).is_some());for bad in ["/room/../auth.sqlite","/room/volume-patches/frame_../secret.bin","/room/volume-patches/frame_.bin","/arbitrary.sog"]{assert!(asset_path(bad,p).is_none());}}
}
