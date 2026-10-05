import test from 'node:test';
import assert from 'node:assert/strict';
import { timeline, SETTLE_MS, OUTCOME_MS, ROUTE_MS } from '../src/timeline.ts';
import { delayedMovement } from '../src/timeline.ts';

test('shooter starts after the configured physical delay, regardless of presentation pace', () => {
  assert.equal(delayedMovement(.49, 2, 1), 0);
  assert.equal(delayedMovement(.5, 2, 1), 0);
  assert.ok(delayedMovement(.6, 2, 1) > 0);
  assert.equal(delayedMovement(1, .8, 1), 0);
  assert.equal(delayedMovement(1, 2, 1), 1);
  assert.ok(delayedMovement(.3, 2, 0) > 0);
});
import { displayPosition, shooterOffset, CORNER_Y } from '../src/court.ts';

test('all crasher counts finish the return, pause briefly, then resume automatically', () => {
  for (let count = 1; count <= 4; count++) {
    const t = timeline(count);
    const stages = [0, t.heat, t.fade, t.routes, t.move, t.reset, t.settle, t.ready, t.total];
    assert.ok(stages.every((stage, i) => !i || stage > stages[i - 1]));
    assert.equal(t.move - t.routes, count * ROUTE_MS);
    assert.equal(t.ready - t.settle, SETTLE_MS);
    assert.equal(t.total - t.ready, OUTCOME_MS);
  }
});

test('Mills presentation marker clears the line without changing measured coordinates', () => {
  const data = { shot: { shooter: 'Patty Mills', region: 'right corner three' }, shotStart: [-12.7328125, -6.41796875] };
  const original = JSON.stringify(data);
  const measured = [...data.shotStart];
  const shown = displayPosition(data, 'Patty Mills', measured);
  assert.ok(shown[1] < -CORNER_Y - 0.3);
  assert.equal(shown[0], measured[0]);
  assert.equal(JSON.stringify(data), original);
  assert.deepEqual(measured, data.shotStart);
  assert.deepEqual(displayPosition(data, 'Other player', measured), measured);
});

test('do not adjust ordinary two-pointers or threes already clear of the line', () => {
  assert.deepEqual(shooterOffset({ shot: { region: 'right corner two' }, shotStart: [-12.7, -6.4] }), [0, 0]);
  assert.deepEqual(shooterOffset({ shot: { region: 'right corner three' }, shotStart: [-12.7, -7.1] }), [0, 0]);
  assert.deepEqual(shooterOffset({ shot: { region: 'middle three' }, shotStart: [-5, 0] }), [0, 0]);
});
import { observedRoute } from '../src/observed.ts';
import { playbackTimeline, realPlayTimeline, realPlayPhaseFrames, PRE_MS, REAL_ROUTE_STEP_MS } from '../src/timeline.ts';

test('real playback has no recommendation hold and follows the observed duration', () => {
  for (let count=1; count<=4; count++) {
    const t = playbackTimeline(count, 'actual', 2.6);
    assert.equal(t.ready, PRE_MS);
    assert.equal(t.total, PRE_MS+2600);
    assert.ok(playbackTimeline(count, 'simulation', 2.6).ready > PRE_MS);
  }
});

test('guided real play explains the release model before preserving the observed rebound duration', () => {
  const t = realPlayTimeline(5, 2.6);
  assert.equal(t.heat, PRE_MS);
  assert.equal((t.fade - t.heat - 1200) / PLAYBACK_BASE_RATE, 1000);
  assert.ok(t.routes > t.fade);
  assert.ok(REAL_ROUTE_STEP_MS >= 2000);
  assert.ok(t.ready > t.routes);
  assert.equal(t.ready - t.routes, 5 * REAL_ROUTE_STEP_MS + 450);
  assert.equal(t.total - t.ready, 2600);
});

test('phase snapshots show the opening setup and the completed routes and rebound', () => {
  for (let count = 0; count <= 5; count++) {
    const guided = realPlayTimeline(count, 2.6);
    const frames = realPlayPhaseFrames(count, 2.6);
    assert.equal(frames['build-up'], 0);
    assert.equal(frames.landing, guided.heat);
    // All routes have completed, but the shot outcome has not started.
    assert.ok(frames.routes >= guided.routes + count * REAL_ROUTE_STEP_MS);
    assert.ok(frames.routes < guided.ready);
    assert.equal(frames.outcome, guided.total);
  }
});

test('actual arrows interpolate the release and rebound boundaries without future frames', () => {
  const track = [[-.1,0,0],[.1,2,0],[.5,2,2],[1,4,2],[1.5,99,99]];
  const original=JSON.stringify(track);
  assert.deepEqual(observedRoute(track,.75), [[1,0],[2,0],[2,2],[3,2]]);
  assert.equal(JSON.stringify(track),original);
});

test('missing observed paths are explicitly absent, never recommended routes', () => {
  assert.deepEqual(observedRoute([],2),[]);
  assert.deepEqual(observedRoute([[.1,0,0],[2,1,1]],1),[]);
  assert.deepEqual(observedRoute([[0,0,0],[1,1,1]],2),[]);
});
import { PLAYBACK_BASE_RATE } from '../src/timeline.ts';
test('displayed 1x uses the previous 0.75x pace', () => {
  assert.equal(1000 * 1 * PLAYBACK_BASE_RATE, 750);
  assert.equal(1000 * .5 * PLAYBACK_BASE_RATE, 375);
});
