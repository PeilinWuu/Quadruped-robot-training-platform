import * as pc from 'playcanvas';
// Synthetic perturbation for task discrimination, not a new Pyro or combustion dataset.
export function createStoveAnomaly(app){
 const vertex=`attribute vec3 aPosition;uniform mat4 matrix_model;uniform mat4 matrix_viewProjection;varying vec3 vWorld;void main(){vec4 p=matrix_model*vec4(aPosition,1.);vWorld=p.xyz;gl_Position=matrix_viewProjection*p;}`;
 const fragment=`precision highp float;
#include "screenDepthPS"
varying vec3 vWorld;uniform vec3 view_position;uniform float uTime;uniform float uPower;uniform vec2 uResolution;
void main(){
 vec3 center=vec3(9.11,1.32,-6.60),ro=view_position-center,rd=normalize(vWorld-view_position),safe=sign(rd+vec3(1e-10))*max(abs(rd),vec3(1e-6));
 vec3 a=(vec3(-.30,-.36,-.30)-ro)/safe,b=(vec3(.30,.40,.30)-ro)/safe,lo=min(a,b),hi=max(a,b);
 float start=max(0.,max(lo.x,max(lo.y,lo.z))),end=min(hi.x,min(hi.y,hi.z));
 end=min(end,getLinearScreenDepth(gl_FragCoord.xy/uResolution)/max(-(matrix_view*vec4(rd,0.)).z,1e-5)-.001);if(end<=start)discard;
 float ds=(end-start)/64.,sum=0.;
 for(int i=0;i<64;i++){vec3 p=ro+rd*(start+(float(i)+.5)*ds);float y=(p.y+.36)/.76;
  float r=length(p.xz+vec2(.035*sin(y*13.+uTime*9.),.025*cos(y*15.+uTime*7.)));
  float width=.18*pow(max(0.,1.-y),.8);sum+=exp(-pow(r/max(.005,width),2.))*smoothstep(0.,.08,y)*(1.-smoothstep(.7,1.,y))*ds*uPower;
 }
 vec3 color=vec3(1.)-exp(-sum*vec3(24.,6.,.3));gl_FragColor=vec4(color,clamp(sum*3.,0.,.9));
}`;
 const mat=new pc.ShaderMaterial({uniqueName:'episode-stove-anomaly',attributes:{aPosition:pc.SEMANTIC_POSITION},vertexGLSL:vertex,fragmentGLSL:fragment});
 mat.blendType=pc.BLEND_PREMULTIPLIED;mat.cull=pc.CULLFACE_FRONT;mat.depthTest=false;mat.depthWrite=false;
 const entity=new pc.Entity('Synthetic stove anomaly');entity.addComponent('render',{type:'box',material:mat});entity.setPosition(9.11,1.34,-6.60);entity.setLocalScale(.6,.76,.6);entity.enabled=false;app.root.addChild(entity);
 return {entity,update(time,power){entity.enabled=power>1e-4;mat.setParameter('uTime',time);mat.setParameter('uPower',power);mat.setParameter('uResolution',[app.graphicsDevice.width,app.graphicsDevice.height]);}};
}
