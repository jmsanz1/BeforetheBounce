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
import { playbackTimeline, realPlayTimeline, realPlayPhaseFrames, PRE_MS, REAL_ROUTE_STEP_MS, COVERAGE_MS } from '../src/timeline.ts';
import { heatmapCoverage, planCoverage } from '../src/coverage.ts';
import { recommendedPositions } from '../src/movement.ts';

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
  assert.equal(t.coverage - t.routes, 5 * REAL_ROUTE_STEP_MS + 450);
  assert.equal(t.ready - t.coverage, COVERAGE_MS);
  assert.equal(t.total - t.ready, 2600);
});

test('every phase button seeks to its opening frame', () => {
  for (let count = 0; count <= 5; count++) {
    const guided = realPlayTimeline(count, 2.6);
    const frames = realPlayPhaseFrames(count, 2.6);
    assert.equal(frames['build-up'], 0);
    assert.equal(frames.landing, guided.heat);
    assert.equal(frames.routes, guided.routes);
    assert.equal(frames.coverage, guided.coverage);
    assert.ok(frames.routes < frames.coverage && frames.coverage < frames.outcome);
    assert.equal(frames.outcome, guided.ready);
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

test('coverage sums landing mass and deduplicates teammates for each team', () => {
  const surface = [[0,0,2,1,true], [4,0,1,.5,true], [8,0,1,.5,true]];
  const result = heatmapCoverage(surface, [[0,0],[0,.2]], [[0,0],[4,0]]);
  assert.equal(result.attack, .5);
  assert.equal(result.defence, .75);
  assert.ok(result.cells[0].offensive && result.cells[0].defensive);
  assert.equal(heatmapCoverage([], [], []).attack, 0);
  assert.equal(heatmapCoverage(surface, [], []).defence, 0);
});

test('coverage responds to edited targets and never reads future tracks or actual landing', () => {
  const data = { surface: [[0,0,.7,1,true],[4,0,.3,.4,true]], attackers: [{start:[4,0], end:[0,0]}], defenders: [{start:[4,0], end:[4,0]}] };
  assert.equal(planCoverage(data).attack, .7);
  assert.equal(planCoverage(data,true).attack, .3);
  assert.equal(planCoverage({...data, actualLanding:[999,999], actualRebounderId:2}).attack,.7);
  assert.equal(planCoverage({...data, attackers:[{start:[4,0],end:[4,0]}]}).attack,.3);
});

test('matched defenders follow every role with the same progress and shooter delay', () => {
  const data = {
    attackers: [
      {name:'Shooter',start:[0,0],end:[4,0],movementDelayS:1,action:'rebound'},
      {name:'Retreat',start:[0,2],end:[3,2],action:'retreat'},
      {name:'Hold',start:[0,4],end:[0,4],action:'hold'},
    ],
    defenders:[
      {matchup:'Retreat',start:[-1,2],end:[2,2]},
      {matchup:'Shooter',start:[-1,0],end:[2,0]},
      {matchup:'Hold',start:[-1,4],end:[-1,4]},
    ],
  };
  const before = JSON.stringify(data);
  const delayed = recommendedPositions(data, index => delayedMovement(.4,2,data.attackers[index].movementDelayS));
  assert.deepEqual(delayed.defence[1],[-1,0]);
  assert.ok(delayed.defence[0][0] > -1);
  const halfway = recommendedPositions(data, () => .5);
  assert.deepEqual(halfway.attack[0],[2,0]);
  assert.deepEqual(halfway.defence[1],[.5,0]);
  assert.deepEqual(halfway.defence[2],[-1,4]);
  assert.equal(JSON.stringify(data), before);
});

import { catchTime, contestProbabilities, contestUtility } from '../src/contest.ts';

test('browser contest matches the Python contest on the same inputs', () => {
  // Reference values from beforethebounce.contest with the same coefficients.
  const c = { distance: -1.6, defender: 0.4, approach: 0.57, hoopSide: -0.84, frictionDistance: 0.33 };
  const h = -12.7254;
  const players = [
    { start: [h + 6, 0], end: [h + 3, 0], defender: false, friction: 1 },
    { start: [h + 1, 0.5], end: [h + 1, 0.5], defender: true },
  ];
  const cell = [h + 2, 1];
  assert.ok(Math.abs(contestUtility(players[0], cell, c) - -1.2466732237475502) < 1e-9);
  assert.ok(Math.abs(contestUtility(players[1], cell, c) - -2.228854381999832) < 1e-9);
  const shares = contestProbabilities(players, cell, c);
  assert.ok(Math.abs(shares[0] - 0.7275407913628835) < 1e-9);
  assert.equal(contestProbabilities([{ ...players[0], outOfContest: true }, players[1]], cell, c)[0], 0);
});

test('browser contest gives distance less weight the longer the ball is off the rim, as Python does', () => {
  // Reference values from beforethebounce.contest, ContestCoefficients(-2.9, 0.4, 0.57, -0.84, 1.3, 0.33, 0.55, 0.125, 0.02), 7 m shot.
  const c = { distance: -2.9, defender: 0.4, approach: 0.57, hoopSide: -0.84, distanceTime: 1.3, frictionDistance: 0.33,
    catchIntercept: 0.55, catchPerCell: 0.125, catchPerShot: 0.02, shotDistance: 7 };
  const h = -12.7254;
  const players = [
    { start: [h + 6, 0], end: [h + 3, 0], defender: false, friction: 1 },
    { start: [h + 1, 0.5], end: [h + 1, 0.5], defender: true },
  ];
  const cell = [h + 2, 1];
  assert.ok(Math.abs(catchTime(cell, c) - 0.9695084971874738) < 1e-9);
  assert.ok(Math.abs(contestUtility(players[0], cell, c) - -1.3158120243131193) < 1e-9);
  assert.ok(Math.abs(contestUtility(players[1], cell, c) - -2.2731720794660393) < 1e-9);
  assert.ok(Math.abs(contestProbabilities(players, cell, c)[0] - 0.7225929329702999) < 1e-9);
  // A ball that comes down farther out stays up longer.
  assert.ok(catchTime([h + 5, 0], c) > catchTime([h + 1.5, 0], c));
});

import { axisMax, barShare, findingById, interval, percent, signed } from '../src/evidenceMath.ts';

test('evidence bars share a readable axis and never vanish or overflow', () => {
  assert.equal(axisMax([0.213, 0.083, 0.043], 0.05), 0.25);
  assert.equal(axisMax([0.25], 0.05), 0.25);
  assert.equal(axisMax([], 5), 5);
  assert.equal(barShare(0.125, 0.25), 0.5);
  assert.equal(barShare(0, 0.25), 0.01);
  assert.equal(barShare(9, 0.25), 1);
  assert.equal(barShare(0, 20, 0), 0);
});

test('evidence figures are printed from the report, with sign and interval', () => {
  assert.equal(percent(0.354), '35%');
  assert.equal(percent(0.089, 1), '8.9%');
  assert.equal(interval([0.332, 0.378], 100, 0, '%'), '[33%, 38%]');
  assert.equal(signed(-8.2), '−8.2');
  assert.equal(signed(-0.0001, 2), '0.00');
  assert.equal(signed(1.44), '+1.4');
  assert.equal(findingById([{ id: 'presence', radius_m: 3 }], 'presence').radius_m, 3);
  assert.equal(findingById([], 'presence'), undefined);
});



import { adviceHeadline, adviceLine } from '../src/releaseAdvice.ts';

test('release advice is worded as a modeled counterfactual and stays silent under a point', () => {
  const mills = { playerId: 1, player: 'Patty Mills', from: [-6, 2], to: [-6.9, 1.6], direction: 'towards the rim', probability: 0.312, gain: 0.052, material: true };
  const still = { ...mills, playerId: 2, player: 'Rokas Giedraitis', gain: 0.004, material: false };
  const advice = { stepM: 1, minGain: 0.01, planProbability: 0.26, players: [mills, still], best: mills };
  assert.equal(adviceHeadline(advice), 'In the model, had Patty Mills started a meter towards the rim, the same plan would be worth 31% instead of 26%.');
  assert.equal(adviceLine(mills, 1), 'Start a meter towards the rim: +5 points.');
  assert.equal(adviceLine({ ...mills, gain: 0.012 }, 1), 'Start a meter towards the rim: +1 point.');
  assert.match(adviceLine(still, 1), /^Already well placed/);
  assert.match(adviceHeadline({ ...advice, best: null }), /^No single step of a meter/);
  assert.match(adviceHeadline({ ...advice, players: [], best: null }), /no rebounder/);
});

import { longReboundLines } from '../src/longRebounds.ts';

test('long-rebound note reports the split from the payload and stays quiet when there is none', () => {
  const split = { longM: 2.5, longShare: 0.412, longCatchS: 1.202, shortCatchS: 0.914, attackLong: 0.11, attackShort: 0.569, bestLong: { player: 'Khalifa Diop', share: 0.11 } };
  const lines = longReboundLines(split);
  assert.equal(lines.lead, '41% of likely misses come down more than 2.5m from the rim, staying off the rim about 1.2 s against 0.9 s for the short ones.');
  assert.equal(lines.detail, 'In the model, this plan wins 11% of the long rebounds and 57% of the short ones. Best placed for a long ball: Khalifa Diop (11%).');
  assert.equal(longReboundLines(undefined), null);
  assert.equal(longReboundLines({ ...split, longShare: 0.02 }), null);
  assert.ok(!longReboundLines({ ...split, bestLong: null }).detail.includes('Best placed'));
});

test('stacked bar parts are rounded so they add up to the shown total', async () => {
  const { roundedParts } = await import('../src/evidenceMath.ts');
  const total = (values) => values.reduce((sum, value) => sum + value, 0).toFixed(1);
  // Rounded one by one these read 9.8 + 0.6 = 10.4 against a total of 10.3.
  assert.deepEqual(roundedParts([9.76, 0.54]), [9.8, 0.5]);
  assert.equal(total(roundedParts([9.76, 0.54])), (9.76 + 0.54).toFixed(1));
  // And 14.3 + 6.3 = 20.6 against 20.7.
  assert.equal(total(roundedParts([14.34, 6.34])), (14.34 + 6.34).toFixed(1));
  assert.deepEqual(roundedParts([1, 2, 3]), [1, 2, 3]);
});
