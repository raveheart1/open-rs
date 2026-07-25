// Orbit-follow camera: perspective fov ~25, fixed ~45deg pitch, yaw via
// arrow keys or middle-mouse drag, zoom via Up/Down or wheel.
import * as THREE from 'three';

export class GameCamera {
  camera: THREE.PerspectiveCamera;
  yaw = Math.PI * 0.25;
  targetYaw = this.yaw;
  dist = 26;
  targetDist = 26;
  invert = false;
  followX = 0;
  followZ = 0;
  private smoothX = 0;
  private smoothZ = 0;
  private rotDir = 0; // -1/0/1 from arrow keys
  private zoomDir = 0;
  private dragging = false;
  groundHeightAt: (wx: number, wz: number) => number = () => 0;

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(25, aspect, 0.1, 400);
  }

  setRotDir(d: number): void {
    this.rotDir = d;
  }

  setZoomDir(d: number): void {
    this.zoomDir = d;
  }

  zoom(delta: number): void {
    this.targetDist = THREE.MathUtils.clamp(this.targetDist + delta, 10, 60);
  }

  startDrag(): void {
    this.dragging = true;
  }

  endDrag(): void {
    this.dragging = false;
  }

  dragBy(dxPixels: number): void {
    const dir = this.invert ? -1 : 1;
    this.targetYaw += dxPixels * 0.008 * dir;
  }

  snapFollow(wx: number, wz: number): void {
    this.followX = wx;
    this.followZ = wz;
    this.smoothX = wx;
    this.smoothZ = wz;
  }

  update(dt: number): void {
    if (this.rotDir !== 0) {
      const dir = this.invert ? -1 : 1;
      this.targetYaw += this.rotDir * dir * 2.2 * dt;
    }
    if (this.zoomDir !== 0) this.zoom(this.zoomDir * 26 * dt);

    // smooth yaw/dist
    const k = 1 - Math.pow(0.0001, dt);
    this.yaw += (this.targetYaw - this.yaw) * k;
    this.dist += (this.targetDist - this.dist) * k;

    // smooth follow
    const fk = 1 - Math.pow(0.001, dt);
    this.smoothX += (this.followX - this.smoothX) * fk;
    this.smoothZ += (this.followZ - this.smoothZ) * fk;

    const pitch = Math.PI / 4; // fixed ~45 degrees
    const cx = this.smoothX + Math.sin(this.yaw) * Math.cos(pitch) * this.dist;
    const cz = this.smoothZ + Math.cos(this.yaw) * Math.cos(pitch) * this.dist;
    let cy = Math.sin(pitch) * this.dist;
    // never sink below terrain + 2
    const gh = this.groundHeightAt(cx, cz) + 2;
    if (cy < gh) cy = gh;
    this.camera.position.set(cx, cy, cz);
    this.camera.lookAt(this.smoothX, 0.5, this.smoothZ);
  }
}
