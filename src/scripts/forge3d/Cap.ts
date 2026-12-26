import * as T from 'three';

// The intersection segments are consistently directed by triangle winding.
// Accumulate signed triangle fans in stencil, so inner contours can form holes.
export class Cap extends T.Group {
  private face = new T.Mesh(
    new T.PlaneGeometry(),
    new T.ShaderMaterial({
      side: T.DoubleSide,
      stencilWrite: true,
      stencilFunc: T.NotEqualStencilFunc,
      vertexShader: `void main(){ gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }`,
      fragmentShader: `void main(){
 float stripe = step(1.5,mod(gl_FragCoord.x+gl_FragCoord.y,9.));
 gl_FragColor=vec4(mix(vec3(0.84,0.19,0.03),vec3(1.,0.47,0.115),stripe),1.);
 #include <colorspace_fragment>
 }`,
    }),
  );
  private fans = [T.FrontSide, T.BackSide].map((side) => {
    const op =
      side === T.FrontSide
        ? T.IncrementWrapStencilOp
        : T.DecrementWrapStencilOp;
    const mesh = new T.Mesh(
      new T.BufferGeometry(),
      new T.MeshBasicMaterial({
        side,
        stencilWrite: true,
        colorWrite: false,
        depthTest: false,
        depthWrite: false,
        stencilZPass: op,
      }),
    );
    mesh.renderOrder = -2;
    mesh.frustumCulled = false;
    return mesh;
  });
  constructor() {
    super();
    this.face.renderOrder = -1;
    this.visible = false;
    this.add(...this.fans, this.face);
  }
  draw(points: number[], plane: T.Plane, span: number) {
    this.visible = points.length > 0;
    if (!this.visible) return;
    const center = plane.coplanarPoint(new T.Vector3());
    // Move just inside the retained half-space to avoid precision loss at the clip boundary.
    const shift = plane.normal.clone().multiplyScalar(span * 0.00001);
    const data = new Float32Array(points.length * 1.5);
    for (let i = 0, j = 0; i < points.length; i += 6, j += 9) {
      center.toArray(data, j);
      data.set(points.slice(i, i + 6), j + 3);
    }
    const geometry = new T.BufferGeometry().setAttribute(
      'position',
      new T.BufferAttribute(data, 3),
    );
    for (const mesh of this.fans) {
      mesh.geometry.dispose();
      mesh.geometry = geometry;
      mesh.position.copy(shift);
    }
    this.face.scale.setScalar(span * 5);
    this.face.position.copy(center).add(shift);
    this.face.quaternion.setFromUnitVectors(
      new T.Vector3(0, 0, 1),
      plane.normal,
    );
  }
  dispose() {
    for (const mesh of [...this.fans, this.face]) {
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
  }
}
