"""Evaluate all frozen views, including low-information views; never fuse them."""
import argparse,json,runpy,shutil
from pathlib import Path
import open3d as o3d

F=runpy.run_path(str(Path(__file__).with_name('fuse-gs-mesh-depth.py')))
p=argparse.ArgumentParser();p.add_argument('meshes',type=Path,nargs='+');a=p.parse_args()
source=Path('tmp/gs-mesh-validation/office_01-v3/fresh-validation').resolve()
manifest=json.loads((source/'manifest.json').read_text())
for frame in manifest['frames']:frame['file']=str(source/frame['file'])
for directory in a.meshes:
    out=directory/'fresh-validation';out.mkdir(exist_ok=True)
    shutil.copytree(source/'rgb',out/'rgb',dirs_exist_ok=True)
    mesh=o3d.io.read_triangle_mesh(str(directory/'room_mesh.ply'))
    results=F['validate'](out,manifest['frames'],mesh)
    for result in results:result['low_reference_coverage']=result['reference_pixels']<.5*640*480
    (out/'report.json').write_text(json.dumps(results,indent=2),encoding='utf-8')
    total=sum(r['reference_pixels'] for r in results);hits=sum(r['covered_pixels'] for r in results)
    within=sum(r['covered_pixels']*r['fraction_within_10cm'] for r in results)
    print(str(directory),dict(reference=total,coverage=hits/total,within10cm_over_all_valid_reference=within/total),flush=True)
