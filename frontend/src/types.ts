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
  distanceM: number;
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
  // Release velocity, m/s, and the limits Edit recommendation applies (src/beforethebounce/refine.py).
  velocity?: Point;
  edit?: { reach: number; minRim: number; maxRim: number; minDepth: number; maxDepth: number };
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
  velocity?: Point;
  /** Where the defender really was when the ball reached the rim: the plan never has them do less. */
  floor?: Point;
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
    // The model's own first choice, before it had to beat the real play on points.
    modelChoice?: number;
    // No plan the model can build is worth more points than what the players did.
    realWasFine?: boolean;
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
      reachesArea?: boolean;
      netPerMiss?: number;
      transitionPointsPerMiss?: number;
    }[];
  } | null;
  recommendationSummary?: { action: string; reason: string };
  // Points per miss of the real positioning at rim time and of the displayed plan.
  realPlay?: PlanPoints;
  planPoints?: PlanPoints;
  // Rival transition points per lost rebound by crashers (row) and players back (column), 0-5 each.
  transitionTable?: number[][];
  reboundValue?: number;
  /** Log-odds added per crasher so each is worth the observed lift (opportunities.crasher_lift). */
  crasherLift?: number;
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
  mean_margin?: number;
  mean_winner_points?: number;
  mean_loser_points?: number;
  mean_winner_second_chance_points?: number;
  mean_loser_second_chance_points?: number;
  games_second_chance_points_exceed_margin: Range;
  games_higher_rate_team_won: Range;
  games: Array<{ game_id: number; margin: number; second_chance_points: number; winner_points: number; loser_points: number; winner?: string; loser?: string; date?: string; home?: string; away?: string; home_points?: number; away_points?: number }>;
}

export interface PotentialFinding {
  radius_m: number;
  misses_per_team_game: number;
  per_team_game: { won: number; lost_contested: number; lost_uncontested: number; lost_out_of_play: number };
  contested_win_rate: number;
  recoverable_per_team_game: number;
  recoverable_ci: [number, number];
  by_contest_per_team_game: { offensive_contested: number; offensive_uncontested: number; defensive_contested: number; defensive_uncontested: number };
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
  definition: string;
  tag_shot_delay_median_s: number;
  tag_shot_delay_p90_s: number;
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
  by_shot_class_and_length?: Array<{ shot_class: string; length: "short" | "long"; share: number; shots: number }>;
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

export interface ZoneOptionsFinding {
  hot_zone_share: number;
  shots: number;
  baseline_auc: number;
  joint?: { hot_net_risk_ratio: number; inside_risk_ratio: number; both_risk_ratio: number; both_risk_ratio_ci: [number, number] };
  measures: Array<{ id: string; title: string; definition: string; rates: Array<{ label: string; rate: number; shots: number }>; odds_ratio: number; risk_ratio: number; risk_ratio_ci: [number, number]; held_out_auc: number }>;
}

export interface CrashCostFinding {
  radius_m: number;
  by_crashers: Array<{ label: string; offensive_rebound_rate: number; opponent_transition_rate: number; opponent_points: number; shots: number }>;
  transition_pp_per_crasher: number;
  transition_ci_pp: [number, number];
  oreb_pp_per_crasher: number;
  oreb_ci_pp: [number, number];
  net_points_per_miss_per_crasher: number;
  net_ci: [number, number];
  net_stable_games: [number, number];
  adjusted_net_points_per_miss_per_crasher: number;
  adjusted_net_ci: [number, number];
}

export interface CrashSplitsFinding {
  crash_radius_m: number;
  back_depth_m: number;
  hot_attackers_mean: number;
  hot_defenders_mean: number;
  outnumbered_share: number;
  outnumbering_shots: number;
  by_cover?: Array<{ crashers: string; back: "0" | "1+"; offensive_rebound_rate: number; transition_points: number | null; defensive_rebounds: number; shots: number }>;
  splits: Array<{ crashers: string; back: string; in_between: number; offensive_rebound_rate: number; transition_points: number | null; defensive_rebounds: number; hot_attackers: number; hot_defenders: number; shots: number }>;
}

export interface MatchOneBackFinding {
  misses_per_team_game: number;
  offensive_rebound_rate_now: number;
  offensive_rebounds_now_per_game: number;
  hot_attackers_mean: number;
  hot_defenders_mean: number;
  offensive_rebound_rate_target: number;
  extra_offensive_rebounds_per_game: number;
  extra_offensive_rebounds_ci: [number, number];
  extra_offensive_rebounds_with_game_context?: number;
  value_points: number;
  extra_points_per_game: number;
  split?: Array<{ id: "outnumbered" | "nobody" | "level"; label: string; misses_per_team_game: number; extra_offensive_rebounds_per_game: number; extra_offensive_rebounds_ci: Range }>;
}

export interface WeakSideFinding {
  weak_side_share: number;
  weak_side_ci: Range;
  shots: number;
  three_weak_side_share: number;
  two_weak_side_share: number;
  corner_weak_side_share: number;
  corner_shots: number;
  central_band_m: number;
}

interface LengthClass { median_m: number; within_3m: number; beyond_long: number; shots: number }

export interface LengthFinding {
  long_threshold_m: number;
  three: LengthClass;
  two: LengthClass;
  long_offensive_rate: number;
  long_shots: number;
}

export interface TeamsFinding {
  teams: number;
  correlation: number;
  correlation_ci: Range;
  table: Array<{ team: string; offensive_rebound_rate: number; crashers: number; shots: number }>;
  by_game?: Array<{ game_id: number; team: string; opponent: string; offensive_rebound_rate: number; crashers: number; shots: number }>;
  by_game_correlation?: number;
}

export interface ByQuarterFinding {
  rows: Array<{ label: string; offensive_rebound_rate: number; expected_rate: number; hot_attackers_mean: number; shots: number }>;
  fourth_minus_first: number | null;
  fourth_minus_first_ci: Range;
}

export interface FatigueScoreFinding {
  id: "fatigue_score";
  crash_radius_m: number;
  crash_rate: number;
  stint: Array<{ label: string; rate: number; within_player_rate: number; attackers: number; players: number }>;
  within_pp_per_minute: number;
  within_pp_per_minute_ci: [number, number];
  margin: Array<{ label: string; crashers: number; offensive_rebound_rate: number; shots: number }>;
  spots?: Array<{ label: "inside" | "middle" | "outside"; players: number; release_rim_m: number; crash_rate: number; share_of_chances: number; share_of_long_stints: number }>;
  crashers_per_point_of_margin: number;
  crashers_per_point_of_margin_ci: [number, number];
}

export interface SafetyDepthFinding {
  id: "safety_depth";
  rows: Array<{ label: string; transition_rate: number; transition_points: number; defensive_rebounds: number }>;
  deep_minus_shallow: number | null;
  deep_minus_shallow_ci: [number, number];
}

export type ShotMapJob = "peak" | "crash" | "balance" | "step" | "safety";
export type ShotMapRole = "rebound" | "hold" | "retreat";

export interface ShotMapOption {
  /** Teammates sent to the rebound; the shooter is never one of them. */
  rebounders: number;
  /** Attackers within the crash radius when the ball reaches the rim, the shooter included. */
  crashers: number;
  back: number;
  offensiveReboundChance: number;
  transitionPointsPerDefensiveRebound: number | null;
  transitionSupport: number;
  transitionPointsPerMiss: number | null;
  netPointsPerMiss: number | null;
}

/** A free shot and five-on-five setup with the modeled best response. */
export interface ShotMapPayload {
  shot: { x: number; y: number; three: boolean; region: string; distance: number; shotType: string; flightS: number; reachM: number; shooterCanGetBack: boolean };
  // origins: the misses behind the heatmap, [shot x, shot y, weight relative to the heaviest, rebound x, rebound y].
  evidence: { effectiveSamples: number; nearbyShots: number; usedShots?: number; radiusM?: number; origins?: Array<[number, number, number, number, number]> };
  heatmap: { step: number; cells: Array<[number, number, number]> };
  /** The setup the plan was computed from: four teammates, then five defenders (the shooter's first). */
  setup: { teammates: Point[]; defenders: Point[] };
  /** Shooter first, then the teammates in setup order. */
  attackers: Array<{ role: ShotMapRole; shooter: boolean; start: Point; end: Point; reboundShare: number; job?: ShotMapJob }>;
  peak?: Point;
  defenders: Array<{ start: Point; end: Point }>;
  rebounders: number;
  recommendedRebounders: number;
  bestNetRebounders: number;
  shooterAtTheRim: boolean;
  options: ShotMapOption[];
  /** The plan with the coach's own roles, when roles were sent. */
  custom?: ShotMapOption | null;
  reboundValue: number;
  // Most at the rim the games show; the recommendation stops there.
  evidenceCap?: number;
}

export interface PlanPoints {
  chance: number;
  crashers: number;
  back: number;
  gainedPerMiss: number;
  transitionPointsPerMiss: number;
  netPerMiss: number;
  transitionShots?: number;
  // The real play only: each player's modeled share of the rebound, by player id.
  shares?: Record<string, number>;
}
