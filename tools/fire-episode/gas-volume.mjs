import * as pc from 'playcanvas';
// The project's Houdini volume renderer supplies the ray/box integration pattern.
// Here a procedural 3D gas-jet field replaces the furniture-fire cache and ramp.
const vertex=`attribute vec3 aPosition;uniform mat4 matrix_model;uniform mat4 matrix_viewProjection;
varying vec3 vWorld;void main(){vec4 p=matrix_model*vec4(aPosition,1.);vWorld=p.xyz;gl_Position=matrix_viewProjection*p;}`;
const fragment=`precision highp float;
#include "screenDepthPS"
varying vec3 vWorld;
uniform vec3 view_position;uniform vec3 uCenter;
uniform float uTime;uniform float uPower;uniform float uSpread;uniform vec2 uResolution;
float jet(vec3 p,float radius,float count){
 float theta=atan(p.z,p.x),sector=floor(theta/6.2831853*count+.5),a=sector*6.2831853/count;
 float phase=sector*1.618+radius*91.;
 float h=(.014+.044*uPower)*(1.+.06*sin(uTime*16.+phase));
 float q=p.y/h;if(q<-.02||q>=1.)return 0.;q=max(q,0.);
 float radial=length(p.xz)-radius-.018*q;
 float tangent=atan(sin(theta-a),cos(theta-a))*length(p.xz)-.0015*q*q*sin(uTime*10.+phase);
 float d=length(vec2(radial,tangent));
 float width=(.0026+.0014*uPower)*pow(max(.08,1.-q),.70);
 float shell=exp(-pow((d-width*.64)/(.00115+.0003*q),2.));
 float spread=clamp((uSpread*1.2-mod(a+2.27,6.2831853)/6.2831853)/.16,0.,1.);
 return shell*clamp((1.-q)*10.,0.,1.)*clamp((p.y+.001)*1300.,0.,1.)*spread*(.65+.35*uPower);
}
void main(){
 vec3 ro=view_position-uCenter,rd=normalize(vWorld-view_position);
 vec3 safe=sign(rd+vec3(1e-10))*max(abs(rd),vec3(1e-6));
 vec3 a=(vec3(-.115,-.009,-.115)-ro)/safe,b=(vec3(.115,.116,.115)-ro)/safe;
 vec3 nearV=min(a,b),farV=max(a,b);
 float start=max(0.,max(nearV.x,max(nearV.y,nearV.z))),end=min(farV.x,min(farV.y,farV.z));
 float depth=getLinearScreenDepth(gl_FragCoord.xy/uResolution);
 end=min(end,depth/max(-(matrix_view*vec4(rd,0.)).z,1e-5)-.00015);
 if(end<=start)discard;
 float stepSize=(end-start)/192.;vec3 light=vec3(0.);float trans=1.;
 for(int i=0;i<192;i++){
  vec3 p=ro+rd*(start+(float(i)+.5)*stepSize);
  float d=jet(p,.077,56.)+jet(p,.034,28.);
  float q=clamp(p.y/(.014+.044*uPower),0.,1.);
  vec3 color=mix(vec3(.015,.12,1.),vec3(.02,.38,1.),smoothstep(0.,.45,q));
  color=mix(color,vec3(.12,.12,.75),smoothstep(.45,1.,q));
  light+=trans*d*color*stepSize*145.;trans*=exp(-d*stepSize*3.);
 }
 light=vec3(1.)-exp(-light*1.55);
 float alpha=clamp(max(light.r,max(light.g,light.b))*.65,0.,.80);
 gl_FragColor=vec4(light,alpha);
}`;
export function createGasVolume(app,center,index){
 const mat=new pc.ShaderMaterial({uniqueName:'stove-gas-volume-'+index,attributes:{aPosition:pc.SEMANTIC_POSITION},vertexGLSL:vertex,fragmentGLSL:fragment});
 mat.blendType=pc.BLEND_PREMULTIPLIED;mat.cull=pc.CULLFACE_FRONT;mat.depthTest=false;mat.depthWrite=false;
 const entity=new pc.Entity('Gas volume '+index);entity.addComponent('render',{type:'box',material:mat});
 entity.setPosition(center[0],center[1]+.0535,center[2]);entity.setLocalScale(.23,.125,.23);app.root.addChild(entity);
 mat.setParameter('uCenter',center);entity.enabled=false;
 return {entity,update(t,b){entity.enabled=b.level>.0001;mat.setParameter('uTime',t+index*.37);mat.setParameter('uPower',b.level);mat.setParameter('uSpread',b.spread);mat.setParameter('uResolution',[app.graphicsDevice.width,app.graphicsDevice.height]);}};
}
