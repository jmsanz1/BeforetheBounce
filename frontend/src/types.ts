import type { ContestCoefficients } from "./contest";

export type Point = [number, number];
export type TrackPoint = [number, number, number];

export interface ShotCatalogItem {
  homeTeam: string;
  awayTeam: string;
  gameId: number;
  shotId: string;
  label: string;
  shooter: string;
  region: string;
  shotType: string;
  three: boolean;
  actualRebounder: string;
  actualOffensiveRebound: boolean;
}

export type AttackerAction = "rebound" | "hold" | "retreat";
export type StrategyProfile = "aggressive" | "balanced" | "defensive";

export interface Attacker {
  movementDelayS?: number;
  action: AttackerAction;
  id: number;
  name: string;
  start: Point;
  end: Point;
  active: boolean;
  friction: number;
  coverage: number;
  colour: string;
  track: TrackPoint[];
}

export interface Defender {
  id: number;
  name: string;
  start: Point;
  end: Point;
  matchup: string;
  role: string;
  distance: number;
  track: TrackPoint[];
}

export interface Assignment {
  player: string;
  role: string;
  active: boolean;
  defender: string;
  shooter: boolean;
  distance_m: number;
  max_reach_m: number;
  contact_cost_m: number | null;
  paint_cost_m: number | null;
  effective_reach_m: number | null;
  nearest_defender_m: number;
  zone_coverage: number | null;
  transition_threat: string | null;
  transition_margin_m: number | null;
  inside_gain_m?: number | null;
  reason: string;
}

export interface ValidationReport {
  method: "leave-one-game-out";
  games: number;
  shots: number;
  weighted: {
    choiceLogLoss: number;
    topOneAccuracy: number;
    teamOrbBrier: number;
    uniformChoiceLogLoss: number;
    uniformTopOneAccuracy: number;
    baselineTeamOrbBrier: number;
  };
}

export interface DesignerSummary {
  strategyProfile: StrategyProfile | null;
  requested: Point;
  cell: {
    center: Point;
    sizeM: number;
    nearbyLandingShots: number;
  };
  linkedDefender: {
    id: number;
    name: string;
    selection: "nearest_at_release";
    distanceM: number;
    targetDistanceM: number;
    distanceAfterM: number;
    hoopDistanceM: number;
    targetHoopDistanceM: number;
    hoopDistanceAfterM: number;
    shooterHoopDistanceM: number;
    shooterHoopDistanceAfterM: number;
    relativeScale: number;
    lateralFactor: number;
    originalShooterYM: number;
    radialRatio: number;
    tangentRatio: number;
    manual: boolean;
  };
  manualPlayerIds: number[];
  defenderLinks: { attackerId: number; defenderId: number }[];
  autoMovedDefenderIds: number[];
  shotValue: 2 | 3;
  probabilities: {
    make: number;
    offensiveRebound: number;
    makeRange90: Point;
    offensiveReboundRange90: Point;
  };
  expectedPoints: {
    withoutRebound: number;
    withOffensiveRebound: number;
    secondChanceAdded: number;
    pointsAfterOffensiveRebound: number;
    range90: Point;
  };
  baseline: {
    point: Point;
    make: number;
    offensiveRebound: number;
    withoutRebound: number;
    withOffensiveRebound: number;
  };
  evidence: {
    confidence: "low" | "medium" | "high";
    landingEffectiveSamples: number;
    makeEffectiveSamples: number;
    makeNearbyShots: number;
    secondChanceSamples: number;
    selectedGameExcluded: boolean;
  };
}

export interface AnalysisPayload {
  observedRimTimeS?: number | null;
  contest: ContestCoefficients;
  modelRecommendation?: {
    selectedRebounders: number;
    expectedOffensiveRebound: number;
    maximumExpectedOffensiveRebound: number;
    nearMaxGap: number;
    coverageGap: number;
    leakingDefenders: number;
    runningDefenders: string[];
    maximumRebounders: number;
    transitionFloorApplied: boolean;
    unattendedRunners: string[];
    coverCheckRejectedPlans: number;
    planAttackCoverage: number;
    planDefenceCoverage: number;
    holdAttackCoverage: number;
    maximumAttackCoverage: number;
    coverageDecidedPlan: boolean;
    candidates: {
      rebounders: number;
      expectedOffensiveRebound: number;
      attackCoverage: number;
      unattendedRunners: string[];
      rebounderIds: number[];
      retreatIds: number[];
      transitionSafe: boolean;
    }[];
  } | null;
  recommendationSummary?: { action: string; reason: string };
  conversion?: { baseline: number; recommended: number; gain: number };
  surface: [number, number, number, number, boolean][];
  attackers: Attacker[];
  defenders: Defender[];
  ballTrack: TrackPoint[];
  shotStart: Point;
  flightTime: number;
  orientation: number;
  actualLanding: Point | null;
  actualReboundTime: number;
  actualRebounderId: number | null;
  shot: {
    id: string;
    gameId: number;
    shooter: string;
    region: string;
    shotType: string;
    distanceM: number;
    period: number;
    gameClock: number;
    shotClock: number;
    actualRebounder: string;
    actualOffensiveRebound: boolean;
  };
  metrics: {
    effectiveSamples: number;
    availableTimeS: number;
    estimatedRimArrivalS: number;
    crashers: number;
    balance: number;
    likelyMass: number;
  };
  assignments: Assignment[];
  designer?: DesignerSummary;
}
