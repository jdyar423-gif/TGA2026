// Dev probe: Rapier step cost vs number of static cuboid colliders (are 10k kerb boxes expensive?).
import RAPIER from '@dimforge/rapier3d-compat';
await RAPIER.init();
for (const N of [100, 2000, 10000]) {
  const W = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  const fixed = W.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  for (let i = 0; i < N; i++) W.createCollider(RAPIER.ColliderDesc.cuboid(0.15, 0.1, 2).setTranslation((i % 100) * 12 - 600, 0.1, Math.floor(i / 100) * 12 - 600), fixed);
  W.createCollider(RAPIER.ColliderDesc.cuboid(1000, 1, 1000).setTranslation(0, -1, 0), fixed);
  const dyn = W.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(3, 1, 3)); W.createCollider(RAPIER.ColliderDesc.cuboid(0.4, 0.5, 1), dyn);
  const kin: RAPIER.RigidBody[] = [];
  for (let k = 0; k < 40; k++) { const b = W.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(k * 5, 0.7, 50)); W.createCollider(RAPIER.ColliderDesc.cuboid(0.9, 0.7, 2.2), b); kin.push(b); }
  const eq = new RAPIER.EventQueue(true);
  for (let i = 0; i < 60; i++) W.step(eq);
  const t0 = performance.now();
  for (let i = 0; i < 600; i++) { for (const b of kin) { const p = b.translation(); b.setNextKinematicTranslation({ x: p.x + 0.1, y: p.y, z: p.z }); } W.step(eq); }
  console.log(`N=${N} static cuboids: ${((performance.now() - t0) / 600).toFixed(3)} ms/step`);
}
