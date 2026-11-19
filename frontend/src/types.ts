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
    evidenceCap: number;
    evidenceCapApplied: boolean;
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
      withinEvidence: boolean;
    }[];
  } | null;
  recommendationSummary?: { action: string; reason: string };
  longRebounds?: LongReboundSplit;
  conversion?: { baseline: number; recommended: number; gain: number };
  surface: [number, number, number, number, boolean, number?][];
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

type Range = [number, number];
interface RateRow { label: string; rate: number; shots: number }
interface QuickStrikeRow { label: string; opponent_transition_rate: number; quick_shot_rate: number; quick_score_rate: number; quick_points: number; shots: number }
interface QuickRate { label: string; quick_score_rate: number; quick_points: number; shots: number }
interface ShareRow { label: string; share: number; shots: number }
interface ChanceKind { points_per_chance: number; median_duration_s: number; shooting_foul_rate: number; chances: number }

/** Descriptive findings from the event data (`backend/insights.json`); never model outputs. */
export interface ReleaseAdvicePlayer {
  playerId: number;
  player: string;
  from: Point;
  to: Point;
  direction: string;
  probability: number;
  gain: number;
  material: boolean;
}

export interface ReleaseAdvice {
  stepM: number;
  minGain: number;
  planProbability: number;
  players: ReleaseAdvicePlayer[];
  best: ReleaseAdvicePlayer | null;
}

export interface InsightsReport {
  scope: { games: number; missed_field_goals: number; source: string; interval: string };
  importance: Array<{ id: string } & Record<string, unknown>>;
  findings: Array<{ id: string } & Record<string, unknown>>;
}

export interface FrequencyFinding {
  chances: number;
  missed_field_goal_share_of_chances: number;
  missed_field_goal_share_ci: Range;
  rebound_opportunities_per_game: number;
  second_chance_points_per_team_game: number;
  second_chance_share_of_points: number;
  second_chance_share_ci: Range;
  median_margin: number;
  games_second_chance_points_exceed_margin: Range;
  games_higher_rate_team_won: Range;
  games: Array<{ game_id: number; margin: number; second_chance_points: number }>;
}

export interface PotentialFinding {
  radius_m: number;
  misses_per_team_game: number;
  per_team_game: { won: number; lost_contested: number; lost_uncontested: number; lost_out_of_play: number };
}

interface ClassRates { label: "close" | "mid" | "three"; radius_m: number; rebound_p75_m: number; rates: RateRow[]; pp_per_helper: number; shooter_share_of_offensive_rebounds: number; shots: number }

export interface HelpersFinding {
  zone_radius_m: Record<"close" | "mid" | "three", number>;
  close_shot_m: number;
  rates: RateRow[];
  pp_per_helper: number;
  pp_per_helper_ci: Range;
  stable_games: Range;
  by_class: ClassRates[];
}

export interface SecondChanceFinding {
  points_per_possession: number;
  points_per_possession_after_defensive_rebound: number;
  possessions: number;
  by_kind: Record<"second_chance" | "half_court" | "transition", ChanceKind>;
  second_chance_minus_half_court: number;
  second_chance_minus_half_court_ci: Range;
  putback_window_s: number;
  putback_share_of_offensive_rebounds: number;
  putback_points_per_chance: number;
  restricted_area_share_of_shots: number;
}

export interface PresenceFinding {
  radius_m: number;
  attackers_at_release: number;
  attackers_at_rim: number;
  defenders_at_release: number;
  defenders_at_rim: number;
  outnumbered_share: number;
  outnumbered_share_ci: Range;
  by_balance: RateRow[];
  odds_ratio_per_body_of_balance: number;
  odds_ratio_ci: Range;
  stable_games: Range;
}

export interface QuickStrikeFinding {
  window_s: number;
  back_depth_m: number;
  by_crashers: QuickStrikeRow[];
  by_attackers_back: QuickStrikeRow[];
  grid: Array<{ crashers: string; back: string; quick_score_rate: number; quick_points: number; shots: number }>;
  by_surplus_over_defenders_back: QuickRate[];
  one_back_by_who: QuickRate[];
  by_deepest_attacker: QuickRate[];
  quick_score_pp_per_crasher: number;
  quick_score_pp_per_crasher_ci: Range;
  quick_score_pp_per_attacker_back: number;
  quick_score_pp_per_attacker_back_ci: Range;
  attacker_back_stable_games: Range;
  defensive_rebounds: number;
}

export interface UncontestedFinding {
  radius_m: number;
  uncontested_defensive_share: number;
  uncontested_defensive_ci: Range;
  uncontested_offensive_share: number;
  defensive_rebounds: number;
  offensive_rebounds: number;
  attackers_closing_under_half_metre: number;
  attackers_closing_over_one_metre: number;
  in_range_attackers_per_miss: number;
  in_range_reached_zone: number;
  by_shot_class: ShareRow[];
  by_rebound_length: ShareRow[];
}

export interface ValueFinding {
  points_after_offensive_rebound: number;
  opponent_points_after_extra_possession: number;
  points_after_defensive_rebound: number;
  value_points: number;
  value_ci: Range;
  value_stable_games: Range;
  offensive_rebound_rate: number;
  points_per_team_game_per_10pp: number;
}

export interface BodiesFinding {
  radius_m: number;
  release_radius_m: number;
  rates: RateRow[];
  release_rates: RateRow[];
  odds_ratio_per_attacker: number;
  odds_ratio_ci: Range;
  release_odds_ratio_per_attacker: number;
}

export interface InsideFinding { margin_m: number; rates: RateRow[]; odds_ratio_per_attacker: number; odds_ratio_ci: Range; stable_games: Range }

export interface FlightFinding {
  release: { nearest_team_wins: number; nearest_player_wins: number };
  rim: { nearest_team_wins: number; nearest_player_wins: number };
}

export interface LongReboundSplit {
  longM: number;
  longShare: number;
  longCatchS: number | null;
  shortCatchS: number | null;
  attackLong: number | null;
  attackShort: number | null;
  bestLong: { player: string; share: number } | null;
}
