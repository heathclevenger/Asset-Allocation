const pct = (value) => `${(value * 100).toFixed(2)}%`;
const num = (value) => Number.parseFloat(value || 0);
const wholePct = (value) => `${Math.round(value * 100)}%`;
const displayAllocationPct = (category, value) => {
  if (category === "Equity") return `${Math.ceil(value * 100)}%`;
  if (category === "Fixed Income") return `${Math.floor(value * 100)}%`;
  if (category === "Cash") return "1%";
  return wholePct(value);
};

let baseData;
let state;
let results = {};
let frontierResult = null;
let mvoDirty = true;
let mvoTimer = null;
let liveUpdateTimer = null;
let advisorPercentileTimer = null;
let selectedMvoProfile = "Moderate";
let selectedClientProfile = "Moderate";
let selectedMcProfile = "Moderate";
let monteCarloSeed = 75;
let selectedMcAssets = null;
let viewMode = "advisor";
let selectedAllocationPreset = "Unconstrained";
let selectedSubAllocationPreset = "Special";
let selectedAssumptionYear = "2027";
let selectedAssumptionSet = "CORE";
let selectedFundProvider = "Fidelity";
let selectedVolatilityCase = "Neutral";
let selectedInterestRateCase = "Neutral";
let prePdfAssumptionSet = null;
let showPeValuationChart = false;
let showProviderLogoPanel = false;
let overallFrontierCache = null;
let clientOverallFrontierCache = null;
let clientMonteCarloFanCache = null;
let fixedPortfolioCache = null;

const clone = (value) => JSON.parse(JSON.stringify(value));
const escapeHtml = (value) => String(value)
  .replace(/&/g, "&amp;")
  .replace(/</g, "&lt;")
  .replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;");
const defaultVolatilityPercentiles = {
  "Conservative": 50,
  "Balanced": 60,
  "Moderate": 70,
  "Growth": 80,
  "Aggressive Growth": 90,
};
let advisorVolatilityPercentiles = { ...defaultVolatilityPercentiles };

const volatilityCases = {
  "Neutral": 0,
  "Undervalued": 5,
  "Overvalued": -5,
};

const overallVolatilityMultipliers = {
  "Neutral": 1,
  "Undervalued": 1.05,
  "Overvalued": 0.95,
};

const interestRateMultipliers = {
  "Neutral": 1,
  "Loose": 1.05,
  "Restrictive": 0.95,
};

const clientInterestRatePercentileShifts = {
  "Neutral": 0,
  "Loose": 2.5,
  "Restrictive": -2.5,
};

const specialSubAllocationBounds = {
  "U.S. Large Cap": { min: 0.01, max: 0.35 },
  "U.S. Mid Cap": { min: 0, max: 0.20 },
  "U.S. Small Cap": { min: 0, max: 0.20 },
  "U.S. Value": { min: 0, max: 0.30 },
  "U.S. Growth": { min: 0, max: 0.30 },
  "International Developed Equity": { min: 0, max: 0.30 },
  "Emerging Markets Equity": { min: 0, max: 0.10 },
  "U.S. REITs": { min: 0, max: 0.10 },
  "Commodities": { min: 0, max: 0.10 },
  "US Short Treasuries": { min: 0, max: 0.50 },
  "US Intermediate Treasuries": { min: 0, max: 0.50 },
  "US Long Treasuries": { min: 0, max: 0.50 },
  "Investment Grade Corporate": { min: 0, max: 0.50 },
  "High Yield": { min: 0, max: 0.20 },
  "International Fixed Income (H)": { min: 0, max: 0.10 },
  "Cash": { min: 0.01, max: 0.01 },
};

const chartTheme = {
  surface: "#f7f3eb",
  plot: "#f1ece3",
  border: "#cfc7bb",
  grid: "#d9d2c8",
  gridLight: "#e7dfd4",
};

const categoryColor = (category) => ({
  "Equity": "#3d5568",
  "Fixed Income": "#b98256",
  "Alternatives": "#7e8d99",
  "Cash": "#9b9a93",
}[category] || "#6c757d");

const assetColor = (asset, index) => ({
  "U.S. Large Cap": "#005f73",
  "U.S. Value": "#d00000",
  "U.S. Growth": "#ffba08",
  "U.S. Mid Cap": "#9b2226",
  "U.S. Small Cap": "#ee9b00",
  "International Developed Equity": "#6a4c93",
  "Emerging Markets Equity": "#2a9d8f",
  "U.S. REITs": "#bc6c25",
  "Commodities": "#7f4f24",
  "US Short Treasuries": "#1d3557",
  "US Intermediate Treasuries": "#457b9d",
  "US Long Treasuries": "#3a86ff",
  "Investment Grade Corporate": "#2d6a4f",
  "High Yield": "#e76f51",
  "International Fixed Income (H)": "#7209b7",
  "Cash": "#6c757d",
}[asset.name] || [
  "#005f73",
  "#d00000",
  "#ffba08",
  "#9b2226",
  "#ee9b00",
  "#6a4c93",
  "#2a9d8f",
  "#4361ee",
  "#2f6f4e",
  "#bc6c25",
  "#7f4f24",
  "#1d3557",
  "#457b9d",
  "#2d6a4f",
  "#e76f51",
  "#3a86ff",
  "#7209b7",
  "#6c757d",
][index % 14]);

function buildVolatilityModel(profiles) {
  const calculatedHalfWidths = Object.values(profiles)
    .map((profile) => (profile.targetVolMax - profile.targetVolMin) / 2)
    .filter((value) => Number.isFinite(value) && value >= 0);
  const halfWidth = calculatedHalfWidths.length ? Math.max(...calculatedHalfWidths) : 0.005;
  const model = { mode: "feasiblePercentile", halfWidth, profiles: {} };
  Object.entries(profiles).forEach(([name, profile]) => {
    model.profiles[name] = {
      percentile: advisorVolatilityPercentiles[name] ?? defaultVolatilityPercentiles[name] ?? 50,
      halfWidth,
    };
  });
  return model;
}

function ensureVolatilityModel() {
  state.volatilityModel ||= buildVolatilityModel(state.profiles);
  state.volatilityModel.mode = "feasiblePercentile";
  const existingHalfWidths = Object.values(state.volatilityModel.profiles || {})
    .map((rule) => rule.halfWidth)
    .filter((value) => Number.isFinite(value));
  const profileHalfWidths = Object.values(state.profiles)
    .map((profile) => (profile.targetVolMax - profile.targetVolMin) / 2)
    .filter((value) => Number.isFinite(value) && value >= 0);
  if (!Number.isFinite(state.volatilityModel.halfWidth)) {
    state.volatilityModel.halfWidth = existingHalfWidths.length
      ? Math.max(...existingHalfWidths)
      : profileHalfWidths.length
        ? Math.max(...profileHalfWidths)
        : 0.005;
  }
  Object.entries(state.profiles).forEach(([name, profile]) => {
    state.volatilityModel.profiles ||= {};
    state.volatilityModel.profiles[name] ||= {};
    state.volatilityModel.profiles[name].percentile ??= advisorVolatilityPercentiles[name] ?? defaultVolatilityPercentiles[name] ?? 50;
    state.volatilityModel.profiles[name].halfWidth = state.volatilityModel.halfWidth;
  });
}

function applyAssumptionSet(name) {
  if (!state.assumptionSets?.[name]) return;
  selectedAssumptionSet = name;
  const assumptions = state.assumptionSets[name];
  state.assets.forEach((asset, index) => {
    const source = assumptions[index];
    asset.return = source.return;
    asset.volatility = source.volatility;
    asset.sourceMapping = source.sourceMapping;
  });
}

function applyAssumptionYear(year) {
  const yearData = baseData?.assumptionYears?.[year];
  if (!yearData) return false;
  selectedAssumptionYear = year;
  state.generatedFrom = yearData.generatedFrom;
  state.assumptionSets = clone(yearData.assumptionSets);
  state.benchmarks = clone(yearData.benchmarks);
  state.correlation = clone(yearData.correlation);
  selectedAssumptionSet = yearData.selectedAssumptionSet || "CORE";
  applyAssumptionSet(selectedAssumptionSet);
  overallFrontierCache = null;
  clientOverallFrontierCache = null;
  clientMonteCarloFanCache = null;
  fixedPortfolioCache = null;
  frontierResult = null;
  mvoDirty = true;
  results = {};
  return true;
}

function applyVolatilityCase(caseName) {
  selectedVolatilityCase = volatilityCases[caseName] === undefined ? "Neutral" : caseName;
  ensureVolatilityModel();
  const shift = volatilityCases[selectedVolatilityCase];
  Object.entries(advisorVolatilityPercentiles).forEach(([profileName, basePercentile]) => {
    state.volatilityModel.profiles ||= {};
    state.volatilityModel.profiles[profileName] ||= {};
    state.volatilityModel.profiles[profileName].percentile = Math.max(0, Math.min(100, basePercentile + shift));
    state.volatilityModel.profiles[profileName].halfWidth = state.volatilityModel.halfWidth;
  });
  applyVolatilityModel();
}

function percentileValue(values, percentile) {
  const sorted = values.filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  if (!sorted.length) return 0;
  const clamped = Math.max(0, Math.min(100, percentile));
  const pos = (clamped / 100) * (sorted.length - 1);
  const lower = Math.floor(pos);
  const upper = Math.ceil(pos);
  if (lower === upper) return sorted[lower];
  const weight = pos - lower;
  return sorted[lower] * (1 - weight) + sorted[upper] * weight;
}

function seedFromString(value, base = 0) {
  let hash = base >>> 0;
  for (let i = 0; i < value.length; i += 1) {
    hash = Math.imul(hash ^ value.charCodeAt(i), 16777619) >>> 0;
  }
  return hash || 1;
}

function constraintSignature(profile) {
  const categoryPart = state.categories.map((category) => {
    const bounds = profile.categoryBounds[category] || { min: 0, max: 1 };
    return `${category}:${bounds.min.toFixed(5)}-${bounds.max.toFixed(5)}`;
  }).join("|");
  const assetPart = state.assets.map((asset) => (
    `${asset.name}:${asset.category}:${asset.minWeight.toFixed(5)}-${asset.maxWeight.toFixed(5)}`
  )).join("|");
  return `${categoryPart}::${assetPart}`;
}

function sharedConstraintProfile(profileName) {
  const baseProfile = state.profiles[profileName] || Object.values(state.profiles)[0];
  const categoryBounds = {};
  state.categories.forEach((category) => {
    const rows = Object.values(state.profiles)
      .map((profile) => profile.categoryBounds?.[category])
      .filter(Boolean);
    categoryBounds[category] = {
      min: rows.length ? Math.min(...rows.map((bounds) => bounds.min)) : 0,
      max: rows.length ? Math.max(...rows.map((bounds) => bounds.max)) : 1,
    };
  });
  if (categoryBounds.Equity) {
    categoryBounds.Equity = {
      ...categoryBounds.Equity,
      min: 0.24,
      max: 0.99,
    };
  }
  return {
    ...baseProfile,
    categoryBounds,
  };
}

function advisorConstraintProfile(profileName) {
  return state.profiles[profileName] || Object.values(state.profiles)[0];
}

function advisorFeasibleVolatilities(profileName) {
  const profile = advisorConstraintProfile(profileName);
  const vols = [];
  const rand = seededRandom(seedFromString(constraintSignature(profile), 4409));
  for (let i = 0; i < 2200; i += 1) {
    const weights = randomAssetWeights(profile, rand);
    if (!weights) continue;
    const volatility = portfolioStats(weights, state.assets, state.correlation).volatility;
    if (Number.isFinite(volatility)) vols.push(volatility);
  }
  return vols;
}

function feasibleVolatilities(profileName) {
  const profile = sharedConstraintProfile(profileName);
  const vols = [];
  const rand = seededRandom(seedFromString(constraintSignature(profile), 7051));
  for (let i = 0; i < 2200; i += 1) {
    const weights = randomAssetWeights(profile, rand);
    if (!weights) continue;
    vols.push(portfolioStats(weights, state.assets, state.correlation).volatility);
  }
  return vols;
}

function applyVolatilityModel() {
  ensureVolatilityModel();
  const model = state.volatilityModel;
  Object.entries(model.profiles).forEach(([name, rule]) => {
    const feasible = advisorFeasibleVolatilities(name);
    const currentMin = Number(state.profiles[name].targetVolMin);
    const currentMax = Number(state.profiles[name].targetVolMax);
    const fallbackMidpoint = Number.isFinite(currentMin) && Number.isFinite(currentMax)
      ? (currentMin + currentMax) / 2
      : 0;
    const sampledMidpoint = feasible.length ? percentileValue(feasible, Number(rule.percentile)) : fallbackMidpoint;
    const midpoint = Number.isFinite(sampledMidpoint) ? sampledMidpoint : fallbackMidpoint;
    const halfWidth = Number.isFinite(rule.halfWidth)
      ? Math.max(0, rule.halfWidth)
      : Number.isFinite(model.halfWidth)
        ? Math.max(0, model.halfWidth)
        : 0.005;
    rule.halfWidth = halfWidth;
    state.profiles[name].targetVolMin = Math.max(0, midpoint - halfWidth);
    state.profiles[name].targetVolMax = Math.max(0, midpoint + halfWidth);
  });
}

function seededRandom(seed) {
  let x = seed >>> 0;
  return () => {
    x = (1664525 * x + 1013904223) >>> 0;
    return x / 4294967296;
  };
}

function categoryGroups(assets) {
  const groups = {};
  assets.forEach((asset, index) => {
    groups[asset.category] ||= [];
    groups[asset.category].push(index);
  });
  return groups;
}

function allocateWithinBounds(total, indexes, rand) {
  const mins = indexes.map((index) => state.assets[index].minWeight);
  const maxes = indexes.map((index) => state.assets[index].maxWeight);
  const minTotal = mins.reduce((sum, value) => sum + value, 0);
  const maxTotal = maxes.reduce((sum, value) => sum + value, 0);
  if (total < minTotal - 1e-9 || total > maxTotal + 1e-9) return null;
  if (indexes.length === 1) return [total];

  const values = [...mins];
  let remaining = total - minTotal;
  for (let pass = 0; pass < 40 && remaining > 1e-10; pass += 1) {
    const active = values
      .map((value, i) => ({ i, capacity: maxes[i] - value }))
      .filter((row) => row.capacity > 1e-10);
    if (!active.length) break;
    const draws = active.map((row) => row.capacity * (0.15 + rand()));
    const drawTotal = draws.reduce((sum, value) => sum + value, 0) || 1;
    active.forEach((row, i) => {
      const add = Math.min(row.capacity, remaining * draws[i] / drawTotal);
      values[row.i] += add;
    });
    remaining = total - values.reduce((sum, value) => sum + value, 0);
  }
  if (Math.abs(remaining) > 1e-7) {
    const target = remaining > 0
      ? values.findIndex((value, i) => maxes[i] - value > remaining - 1e-9)
      : values.findIndex((value, i) => value - mins[i] > -remaining - 1e-9);
    if (target >= 0) values[target] += remaining;
  }
  return values;
}

function randomAssetWeights(profile, rand) {
  const categoryWeights = randomCategoryWeights(profile, state.categories, rand);
  if (!categoryWeights) return null;
  const weights = Array(state.assets.length).fill(0);
  const groups = categoryGroups(state.assets);
  for (const [category, indexes] of Object.entries(groups)) {
    const allocation = allocateWithinBounds(categoryWeights[category] || 0, indexes, rand);
    if (!allocation) return null;
    indexes.forEach((assetIndex, i) => {
      weights[assetIndex] = allocation[i];
    });
  }
  const total = weights.reduce((sum, value) => sum + value, 0);
  if (Math.abs(total - 1) > 0.0001) return null;
  return weights.map((weight) => weight / total);
}

function portfolioStats(weights, assets, corr) {
  const expectedReturn = weights.reduce((sum, w, i) => sum + w * assets[i].return, 0);
  let variance = 0;
  for (let i = 0; i < weights.length; i += 1) {
    for (let j = 0; j < weights.length; j += 1) {
      variance += weights[i] * weights[j] * assets[i].volatility * assets[j].volatility * corr[i][j];
    }
  }
  const volatility = Math.sqrt(Math.max(variance, 0));
  return { expectedReturn, volatility, sharpe: volatility ? (expectedReturn - 0.031) / volatility : 0 };
}

function covarianceMatrix(assets, corr) {
  return assets.map((assetI, i) => assets.map((assetJ, j) => assetI.volatility * assetJ.volatility * corr[i][j]));
}

function matVec(matrix, vector) {
  return matrix.map((row) => row.reduce((sum, value, index) => sum + value * vector[index], 0));
}

function projectToSimplex(values) {
  const sorted = [...values].sort((a, b) => b - a);
  let cumulative = 0;
  let theta = 0;
  for (let i = 0; i < sorted.length; i += 1) {
    cumulative += sorted[i];
    const candidate = (cumulative - 1) / (i + 1);
    if (i === sorted.length - 1 || sorted[i + 1] <= candidate) {
      theta = candidate;
      break;
    }
  }
  return values.map((value) => Math.max(value - theta, 0));
}

function projectToCappedSimplex(values, caps, mins = null) {
  const floors = mins || values.map(() => 0);
  const floorSum = floors.reduce((sum, floor) => sum + floor, 0);
  const cappedSum = caps.reduce((sum, cap) => sum + cap, 0);
  if (floorSum >= 1 - 1e-10) {
    return floors.map((floor) => floor / Math.max(floorSum, 1e-10));
  }
  if (cappedSum <= 1 + 1e-10) {
    return caps.map((cap) => cap / Math.max(cappedSum, 1e-10));
  }
  let low = Math.min(...values) - Math.max(...caps);
  let high = Math.max(...values);
  for (let i = 0; i < 80; i += 1) {
    const mid = (low + high) / 2;
    const total = values.reduce((sum, value, index) => (
      sum + Math.min(Math.max(value - mid, floors[index]), caps[index])
    ), 0);
    if (total > 1) low = mid;
    else high = mid;
  }
  const theta = (low + high) / 2;
  const projected = values.map((value, index) => Math.min(Math.max(value - theta, floors[index]), caps[index]));
  const total = projected.reduce((sum, value) => sum + value, 0) || 1;
  return projected.map((value) => value / total);
}

function optimizeProjected(start, gradientFn, iterations = 120, step = 0.08) {
  let weights = projectToSimplex(start);
  for (let i = 0; i < iterations; i += 1) {
    const gradient = gradientFn(weights);
    const rate = step / Math.sqrt(i + 1);
    weights = projectToSimplex(weights.map((weight, index) => weight + rate * gradient[index]));
  }
  return weights;
}

function optimizeCappedProjected(start, gradientFn, caps, mins = null, iterations = 120, step = 0.08) {
  let weights = projectToCappedSimplex(start, caps, mins);
  for (let i = 0; i < iterations; i += 1) {
    const gradient = gradientFn(weights);
    const rate = step / Math.sqrt(i + 1);
    weights = projectToCappedSimplex(weights.map((weight, index) => weight + rate * gradient[index]), caps, mins);
  }
  return weights;
}

function upperFrontierEnvelope(portfolios, bucketCount = 80) {
  const rows = portfolios
    .filter((portfolio) => Number.isFinite(portfolio.stats.volatility) && Number.isFinite(portfolio.stats.expectedReturn))
    .sort((a, b) => a.stats.volatility - b.stats.volatility);
  if (rows.length <= 2) return rows;

  const minVol = rows[0].stats.volatility;
  const maxVol = rows.at(-1).stats.volatility;
  const buckets = Array.from({ length: bucketCount }, () => null);
  rows.forEach((portfolio) => {
    const index = Math.min(bucketCount - 1, Math.max(0, Math.floor(((portfolio.stats.volatility - minVol) / Math.max(maxVol - minVol, 1e-8)) * bucketCount)));
    const current = buckets[index];
    if (!current || portfolio.stats.expectedReturn > current.stats.expectedReturn) buckets[index] = portfolio;
  });

  const bestByBucket = buckets.filter(Boolean).sort((a, b) => a.stats.volatility - b.stats.volatility);
  const frontier = [];
  bestByBucket.forEach((portfolio) => {
    if (!frontier.length || portfolio.stats.expectedReturn >= frontier.at(-1).stats.expectedReturn - 0.00005) {
      frontier.push(portfolio);
    }
  });
  return frontier.length >= 2 ? frontier : rows;
}

function concaveUpperFrontier(portfolios) {
  const rows = upperFrontierEnvelope(portfolios, 110)
    .sort((a, b) => a.stats.volatility - b.stats.volatility)
    .filter((portfolio, index, all) => index === 0 || portfolio.stats.volatility - all[index - 1].stats.volatility > 0.00008);
  const increasing = [];
  rows.forEach((portfolio) => {
    if (!increasing.length || portfolio.stats.expectedReturn >= increasing.at(-1).stats.expectedReturn - 0.00002) {
      increasing.push(portfolio);
    }
  });

  const hull = [];
  const slope = (a, b) => (
    (b.stats.expectedReturn - a.stats.expectedReturn) / Math.max(b.stats.volatility - a.stats.volatility, 1e-8)
  );
  increasing.forEach((portfolio) => {
    while (hull.length >= 2) {
      const previousSlope = slope(hull.at(-2), hull.at(-1));
      const nextSlope = slope(hull.at(-1), portfolio);
      if (nextSlope <= previousSlope + 0.03) break;
      hull.pop();
    }
    hull.push(portfolio);
  });
  return hull.length >= 4 ? hull : increasing;
}

function calculateEfficientFrontier(assetIndexes = null) {
  const sourceIndexes = assetIndexes || state.assets.map((_, index) => index);
  const assets = sourceIndexes.map((index) => state.assets[index]);
  const returns = assets.map((asset) => asset.return);
  const excessReturns = returns.map((value) => value - 0.031);
  const correlation = sourceIndexes.map((i) => sourceIndexes.map((j) => state.correlation[i][j]));
  const cov = covarianceMatrix(assets, correlation);
  const count = assets.length;
  const equal = Array(count).fill(1 / count);
  const starts = [equal];

  assets.forEach((_, index) => {
    const weights = Array(count).fill(0);
    weights[index] = 1;
    starts.push(weights);
  });

  returns.forEach((_, index) => {
    const anchor = Array(count).fill(0);
    anchor[index] = 0.72;
    const rest = (1 - anchor[index]) / (count - 1);
    for (let j = 0; j < count; j += 1) {
      if (j !== index) anchor[j] = rest;
    }
    starts.push(anchor);
  });

  const sharpeGradient = (weights) => {
    const covW = matVec(cov, weights);
    const variance = Math.max(weights.reduce((sum, weight, index) => sum + weight * covW[index], 0), 1e-10);
    const volatility = Math.sqrt(variance);
    const excessReturn = weights.reduce((sum, weight, index) => sum + weight * excessReturns[index], 0);
    return excessReturns.map((value, index) => value / volatility - (excessReturn * covW[index]) / Math.pow(volatility, 3));
  };

  const candidates = starts.map((start) => {
    const weights = optimizeProjected(start, sharpeGradient, 90, 0.08);
    return { weights, stats: portfolioStats(weights, assets, correlation) };
  });

  let best = candidates.reduce((winner, candidate) => (candidate.stats.sharpe > winner.stats.sharpe ? candidate : winner), candidates[0]);

  const frontier = [];
  const minVarianceGradient = (weights) => {
    const covW = matVec(cov, weights);
    return covW.map((value) => -2 * value);
  };
  let warmStart = optimizeProjected(equal, minVarianceGradient, 180, 0.35);
  frontier.push({ weights: warmStart, stats: portfolioStats(warmStart, assets, correlation) });

  for (let i = 0; i < 140; i += 1) {
    const riskPenalty = Math.pow(10, 4.4 - (i / 139) * 7.0);
    const gradientFn = (weights) => {
      const covW = matVec(cov, weights);
      return returns.map((value, index) => value - 2 * riskPenalty * covW[index]);
    };
    const primary = optimizeProjected(warmStart, gradientFn, 85, 0.16);
    const secondary = optimizeProjected(i % 4 === 0 ? starts[(i / 4) % starts.length] : best.weights, gradientFn, 65, 0.12);
    warmStart = primary;
    frontier.push({ weights: primary, stats: portfolioStats(primary, assets, correlation) });
    if (i % 3 === 0) frontier.push({ weights: secondary, stats: portfolioStats(secondary, assets, correlation) });
  }

  const assetPoints = assets.map((asset, index) => {
    const weights = Array(count).fill(0);
    weights[index] = 1;
    return { asset, weights, stats: portfolioStats(weights, assets, correlation) };
  });

  const cleanFrontier = concaveUpperFrontier([...frontier, ...assetPoints, best]);
  const expand = (portfolio) => {
    const fullWeights = Array(state.assets.length).fill(0);
    portfolio.weights.forEach((weight, index) => {
      fullWeights[sourceIndexes[index]] = weight;
    });
    return { weights: fullWeights, stats: portfolioStats(fullWeights, state.assets, state.correlation) };
  };
  const expandedFrontier = cleanFrontier.map(expand);
  const expandedBest = expand(best);
  const expandedAssetPoints = assetPoints.map((point) => ({
    asset: point.asset,
    weights: expand(point).weights,
    stats: point.stats,
  }));

  return { best: expandedBest, frontier: expandedFrontier, assetPoints: expandedAssetPoints };
}

function boundedFrontierSignature(assetIndexes) {
  return JSON.stringify({
    assets: assetIndexes.map((index) => {
      const asset = state.assets[index];
      return [asset.name, asset.category, asset.return, asset.volatility, asset.minWeight, asset.maxWeight];
    }),
    correlation: assetIndexes.map((i) => assetIndexes.map((j) => state.correlation[i][j])),
  });
}

function expandSubsetPortfolio(portfolio, sourceIndexes) {
  const fullWeights = Array(state.assets.length).fill(0);
  portfolio.weights.forEach((weight, index) => {
    fullWeights[sourceIndexes[index]] = weight;
  });
  return { weights: fullWeights, stats: portfolioStats(fullWeights, state.assets, state.correlation) };
}

function calculateBoundedEfficientFrontier(assetIndexes) {
  const sourceIndexes = assetIndexes || state.assets.map((_, index) => index);
  const assets = sourceIndexes.map((index) => state.assets[index]);
  const returns = assets.map((asset) => asset.return);
  const excessReturns = returns.map((value) => value - 0.031);
  const correlation = sourceIndexes.map((i) => sourceIndexes.map((j) => state.correlation[i][j]));
  const cov = covarianceMatrix(assets, correlation);
  const count = assets.length;
  const mins = sourceIndexes.map((index) => Math.max(0, state.assets[index].minWeight || 0));
  const caps = sourceIndexes.map((index, i) => Math.max(mins[i] || 0, state.assets[index].maxWeight || 0));
  const equal = projectToCappedSimplex(Array(count).fill(1 / count), caps, mins);
  const starts = [equal];

  assets.forEach((_, index) => {
    const weights = Array(count).fill(0);
    weights[index] = 1;
    starts.push(projectToCappedSimplex(weights, caps, mins));
  });

  returns.forEach((_, index) => {
    const anchor = Array(count).fill(0);
    anchor[index] = 0.72;
    const rest = (1 - anchor[index]) / Math.max(count - 1, 1);
    for (let j = 0; j < count; j += 1) {
      if (j !== index) anchor[j] = rest;
    }
    starts.push(projectToCappedSimplex(anchor, caps, mins));
  });

  const sharpeGradient = (weights) => {
    const covW = matVec(cov, weights);
    const variance = Math.max(weights.reduce((sum, weight, index) => sum + weight * covW[index], 0), 1e-10);
    const volatility = Math.sqrt(variance);
    const excessReturn = weights.reduce((sum, weight, index) => sum + weight * excessReturns[index], 0);
    return excessReturns.map((value, index) => value / volatility - (excessReturn * covW[index]) / Math.pow(volatility, 3));
  };

  const candidates = starts.map((start) => {
    const weights = optimizeCappedProjected(start, sharpeGradient, caps, mins, 90, 0.08);
    return { weights, stats: portfolioStats(weights, assets, correlation) };
  });
  let best = candidates.reduce((winner, candidate) => (candidate.stats.sharpe > winner.stats.sharpe ? candidate : winner), candidates[0]);

  const frontier = [];
  const minVarianceGradient = (weights) => {
    const covW = matVec(cov, weights);
    return covW.map((value) => -2 * value);
  };
  let warmStart = optimizeCappedProjected(equal, minVarianceGradient, caps, mins, 180, 0.35);
  frontier.push({ weights: warmStart, stats: portfolioStats(warmStart, assets, correlation) });

  for (let i = 0; i < 140; i += 1) {
    const riskPenalty = Math.pow(10, 4.4 - (i / 139) * 7.0);
    const gradientFn = (weights) => {
      const covW = matVec(cov, weights);
      return returns.map((value, index) => value - 2 * riskPenalty * covW[index]);
    };
    const primary = optimizeCappedProjected(warmStart, gradientFn, caps, mins, 85, 0.16);
    const secondary = optimizeCappedProjected(i % 4 === 0 ? starts[(i / 4) % starts.length] : best.weights, gradientFn, caps, mins, 65, 0.12);
    warmStart = primary;
    frontier.push({ weights: primary, stats: portfolioStats(primary, assets, correlation) });
    if (i % 3 === 0) frontier.push({ weights: secondary, stats: portfolioStats(secondary, assets, correlation) });
  }

  const cleanFrontier = concaveUpperFrontier([...frontier, best]);
  return {
    best: expandSubsetPortfolio(best, sourceIndexes),
    frontier: cleanFrontier.map((point) => expandSubsetPortfolio(point, sourceIndexes)),
  };
}

function randomSubsetWeightsWithinBounds(sourceIndexes, rand) {
  const mins = sourceIndexes.map((index) => Math.max(0, state.assets[index].minWeight || 0));
  const caps = sourceIndexes.map((index, i) => Math.max(mins[i] || 0, state.assets[index].maxWeight || 0));
  const minTotal = mins.reduce((sum, value) => sum + value, 0);
  const capTotal = caps.reduce((sum, value) => sum + value, 0);
  if (minTotal > 1 + 1e-9 || capTotal < 1 - 1e-9) return null;
  const values = [...mins];
  let remaining = 1 - minTotal;
  for (let pass = 0; pass < 40 && remaining > 1e-10; pass += 1) {
    const active = values
      .map((value, i) => ({ i, capacity: caps[i] - value }))
      .filter((row) => row.capacity > 1e-10);
    if (!active.length) break;
    const draws = active.map((row) => row.capacity * (0.15 + rand()));
    const drawTotal = draws.reduce((sum, value) => sum + value, 0) || 1;
    active.forEach((row, i) => {
      const add = Math.min(row.capacity, remaining * draws[i] / drawTotal);
      values[row.i] += add;
    });
    remaining = 1 - values.reduce((sum, value) => sum + value, 0);
  }
  if (Math.abs(remaining) > 1e-7) return null;
  const fullWeights = Array(state.assets.length).fill(0);
  values.forEach((weight, index) => {
    fullWeights[sourceIndexes[index]] = weight;
  });
  return fullWeights;
}

function clientOverallFeasibleRegion(sourceIndexes, frontier) {
  const rand = seededRandom(seedFromString(boundedFrontierSignature(sourceIndexes), 9221));
  const points = [];
  const seen = new Set();
  const add = (weights) => {
    if (!weights) return;
    const stats = portfolioStats(weights, state.assets, state.correlation);
    const key = `${stats.volatility.toFixed(5)}|${stats.expectedReturn.toFixed(5)}`;
    if (seen.has(key)) return;
    seen.add(key);
    points.push({ x: stats.volatility, y: stats.expectedReturn, stats, weights });
  };
  for (let i = 0; i < 2600; i += 1) add(randomSubsetWeightsWithinBounds(sourceIndexes, rand));
  frontier.forEach((point) => add(point.weights));
  return { points, hull: convexHull(points) };
}
function convexHull(points) {
  if (points.length <= 2) return points;
  const sorted = [...points].sort((a, b) => (a.x === b.x ? a.y - b.y : a.x - b.x));
  const cross = (origin, a, b) => (a.x - origin.x) * (b.y - origin.y) - (a.y - origin.y) * (b.x - origin.x);
  const lower = [];
  sorted.forEach((point) => {
    while (lower.length >= 2 && cross(lower.at(-2), lower.at(-1), point) <= 0) lower.pop();
    lower.push(point);
  });
  const upper = [];
  [...sorted].reverse().forEach((point) => {
    while (upper.length >= 2 && cross(upper.at(-2), upper.at(-1), point) <= 0) upper.pop();
    upper.push(point);
  });
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

function categoryWeightsFromWeights(weights) {
  const categoryWeights = {};
  state.categories.forEach((category) => {
    categoryWeights[category] = weights.reduce((sum, weight, index) => (
      state.assets[index].category === category ? sum + weight : sum
    ), 0);
  });
  return categoryWeights;
}

function isFullyUnconstrainedPreset() {
  return selectedAllocationPreset === "Unconstrained" && selectedSubAllocationPreset === "Unconstrained";
}

function frontierAllowableRegion(frontier, selected) {
  const sorted = frontier
    .filter((point) => point?.stats && Number.isFinite(point.stats.volatility) && Number.isFinite(point.stats.expectedReturn))
    .sort((a, b) => a.stats.volatility - b.stats.volatility);
  if (sorted.length < 2) {
    return {
      points: [{ x: selected.stats.volatility, y: selected.stats.expectedReturn, stats: selected.stats, weights: selected.weights }],
      hull: [],
      mode: "efficient frontier allowable region",
    };
  }

  const returns = sorted.map((point) => point.stats.expectedReturn);
  const returnRange = Math.max(...returns) - Math.min(...returns);
  const ribbon = Math.max(returnRange * 0.018, 0.00045);
  const points = sorted.map((point) => ({
    x: point.stats.volatility,
    y: point.stats.expectedReturn,
    stats: point.stats,
    weights: point.weights,
  }));
  const upper = sorted.map((point) => ({
    x: point.stats.volatility,
    y: point.stats.expectedReturn + ribbon,
    stats: {
      volatility: point.stats.volatility,
      expectedReturn: point.stats.expectedReturn + ribbon,
    },
  }));
  const lower = [...sorted].reverse().map((point) => ({
    x: point.stats.volatility,
    y: Math.max(0, point.stats.expectedReturn - ribbon),
    stats: {
      volatility: point.stats.volatility,
      expectedReturn: Math.max(0, point.stats.expectedReturn - ribbon),
    },
  }));

  return {
    points,
    hull: upper.concat(lower),
    mode: "efficient frontier allowable region",
  };
}

function envelopeAllowableRegion(points, bucketCount = 56) {
  const sorted = points
    .filter((point) => Number.isFinite(point.x) && Number.isFinite(point.y))
    .sort((a, b) => a.x - b.x);
  if (sorted.length < 8) return convexHull(sorted);

  const minVol = sorted[0].x;
  const maxVol = sorted.at(-1).x;
  const buckets = Array.from({ length: bucketCount }, () => ({
    count: 0,
    xSum: 0,
    min: null,
    max: null,
  }));

  sorted.forEach((point) => {
    const bucketIndex = Math.min(
      bucketCount - 1,
      Math.max(0, Math.floor(((point.x - minVol) / Math.max(maxVol - minVol, 1e-8)) * bucketCount))
    );
    const bucket = buckets[bucketIndex];
    bucket.count += 1;
    bucket.xSum += point.x;
    if (!bucket.min || point.y < bucket.min.y) bucket.min = point;
    if (!bucket.max || point.y > bucket.max.y) bucket.max = point;
  });

  const envelope = buckets
    .filter((bucket) => bucket.count > 0 && bucket.min && bucket.max)
    .map((bucket) => ({
      x: bucket.xSum / bucket.count,
      min: bucket.min,
      max: bucket.max,
    }));
  if (envelope.length < 3) return convexHull(sorted);

  const upper = envelope.map((bucket) => ({
    ...bucket.max,
    x: bucket.x,
    stats: {
      volatility: bucket.x,
      expectedReturn: bucket.max.y,
    },
  }));
  const lower = [...envelope].reverse().map((bucket) => ({
    ...bucket.min,
    x: bucket.x,
    stats: {
      volatility: bucket.x,
      expectedReturn: bucket.min.y,
    },
  }));

  return upper.concat(lower);
}

function globalFeasibleRegion(selected, frontier = []) {
  if (isFullyUnconstrainedPreset()) return frontierAllowableRegion(frontier, selected);

  const points = [];
  const seen = new Set();
  const addPoint = (weights) => {
    if (!weights) return;
    const stats = portfolioStats(weights, state.assets, state.correlation);
    const key = `${stats.volatility.toFixed(5)}|${stats.expectedReturn.toFixed(5)}`;
    if (seen.has(key)) return;
    seen.add(key);
    const point = { x: stats.volatility, y: stats.expectedReturn, stats, weights };
    points.push(point);
  };

  const profile = advisorConstraintProfile(selected.profileName || selectedMvoProfile);
  if (profile) {
    const rand = seededRandom(seedFromString(constraintSignature(profile), 4409));
    for (let i = 0; i < 25000; i += 1) {
      try {
        addPoint(randomAssetWeights(profile, rand));
      } catch (_error) {
        break;
      }
    }
  }

  points.push({ x: selected.stats.volatility, y: selected.stats.expectedReturn, stats: selected.stats, weights: selected.weights });
  return {
    points,
    hull: convexHull(points),
    mode: "global allowable weighting region",
  };
}

function randomCategoryWeights(profile, categories, rand) {
  const groups = categoryGroups(state.assets);
  const effectiveBounds = {};
  for (const category of categories) {
    const indexes = groups[category] || [];
    const assetMin = indexes.reduce((sum, index) => sum + state.assets[index].minWeight, 0);
    const assetMax = indexes.reduce((sum, index) => sum + state.assets[index].maxWeight, 0);
    effectiveBounds[category] = {
      min: Math.max(profile.categoryBounds[category].min, assetMin),
      max: Math.min(profile.categoryBounds[category].max, assetMax),
    };
    if (effectiveBounds[category].min > effectiveBounds[category].max + 1e-10) return null;
  }

  const fixed = {};
  const variable = [];
  let remaining = 1;
  for (const category of categories) {
    const bounds = effectiveBounds[category];
    if (Math.abs(bounds.max - bounds.min) < 1e-10) {
      fixed[category] = bounds.min;
      remaining -= bounds.min;
    } else {
      variable.push(category);
    }
  }
  const variableMin = variable.reduce((sum, category) => sum + effectiveBounds[category].min, 0);
  const variableMax = variable.reduce((sum, category) => sum + effectiveBounds[category].max, 0);
  if (remaining < variableMin - 1e-10 || remaining > variableMax + 1e-10) return null;

  const out = { ...fixed };
  for (let i = 0; i < variable.length; i += 1) {
    const category = variable[i];
    if (i === variable.length - 1) {
      out[category] = remaining;
      break;
    }
    const next = variable.slice(i + 1);
    const minLeft = next.reduce((sum, c) => sum + effectiveBounds[c].min, 0);
    const maxLeft = next.reduce((sum, c) => sum + effectiveBounds[c].max, 0);
    const lo = Math.max(effectiveBounds[category].min, remaining - maxLeft);
    const hi = Math.min(effectiveBounds[category].max, remaining - minLeft);
    if (lo > hi + 1e-10) return null;
    out[category] = lo + rand() * Math.max(hi - lo, 0);
    remaining -= out[category];
  }
  if (Math.abs(Object.values(out).reduce((sum, value) => sum + value, 0) - 1) > 0.0001) return null;
  return out;
}

function optimizeProfile(profileName, seedOffset = 17, draws = 900) {
  const profile = advisorConstraintProfile(profileName);
  const rand = seededRandom(seedFromString(constraintSignature(profile), seedOffset));
  let best = null;
  let fallback = null;
  const categories = state.categories;

  for (let i = 0; i < draws; i += 1) {
    const weights = randomAssetWeights(profile, rand);
    if (!weights) continue;
    const stats = portfolioStats(weights, state.assets, state.correlation);
    const categoryWeights = categoryWeightsFromWeights(weights);
    const inTarget = stats.volatility >= profile.targetVolMin && stats.volatility <= profile.targetVolMax;
    const candidate = { profileName, categoryWeights, weights, stats };
    if (inTarget && (!best || stats.expectedReturn > best.stats.expectedReturn)) best = candidate;
    const gap = stats.volatility < profile.targetVolMin
      ? profile.targetVolMin - stats.volatility
      : stats.volatility > profile.targetVolMax
        ? stats.volatility - profile.targetVolMax
        : 0;
    const fallbackScore = -gap + stats.expectedReturn * 0.001;
    if (!fallback || fallbackScore > fallback.score) fallback = { ...candidate, score: fallbackScore };
  }
  if (!best && !fallback) {
    throw new Error(`No feasible portfolios found for ${profileName}. Check the allocation and sub-allocation constraint presets.`);
  }
  return best || fallback;
}

function calculateConstrainedResults() {
  const nextResults = {};
  Object.keys(state.profiles).forEach((profile) => {
    const mvo = optimizeProfile(profile, 17, 900);
    const weights = mvo.weights;
    const total = weights.reduce((sum, weight) => sum + weight, 0) || 1;
    const normalizedWeights = weights.map((weight) => weight / total);
    const categoryWeights = categoryWeightsFromWeights(normalizedWeights);
    nextResults[profile] = {
      profileName: profile,
      categoryWeights,
      weights: normalizedWeights,
      stats: portfolioStats(normalizedWeights, state.assets, state.correlation),
      methods: { mvo },
    };
  });
  return nextResults;
}

function runOptimization() {
  applyVolatilityModel();
  results = calculateConstrainedResults();
  mvoDirty = true;
  renderAll();
  if (mvoIsActive()) refreshMvo();
}

function statusFor(profileName, vol) {
  const profile = state.profiles[profileName];
  if (vol < profile.targetVolMin - 0.0001) return "Below target";
  if (vol > profile.targetVolMax + 0.0001) return "Above target";
  return "In target";
}

function constraintStatus(actual, min, max) {
  return actual >= min - 0.0001 && actual <= max + 0.0001 ? "In range" : "Out of range";
}

function selectedRangeStatus(selected, profileName) {
  const assetsOk = state.assets.every((asset, index) => (
    constraintStatus(selected.weights[index] || 0, asset.minWeight, asset.maxWeight) === "In range"
  ));
  return assetsOk ? "In range" : "Out of range";
}

function renderMvoSelectedStatus(profileName, selected = null, status = "Checking ranges...") {
  const box = document.querySelector("#mvoSelectedStatus");
  if (!box) return;
  const cls = status === "In range" ? "pos" : status === "Checking ranges..." ? "" : "warn";
  box.innerHTML = `<span>Selected:</span>
    <strong>${profileName}</strong>
    <em class="${cls}">${status}</em>`;
}

function renderMetrics() {
  const box = document.querySelector("#metrics");
  if (!box) return;
  box.innerHTML = Object.entries(results).map(([name, result]) => {
    const status = statusFor(name, result.stats.volatility);
    const cls = status === "In target" ? "pos" : "warn";
    return `<div class="metric">
      <div class="label">${name}</div>
      <div class="value">${pct(result.stats.volatility)}</div>
      <div class="status ${cls}">${status}</div>
    </div>`;
  }).join("");
}

function renderSummary() {
  const table = document.querySelector("#summaryTable");
  if (!table) return;
  table.innerHTML = `<thead><tr>
    <th>Portfolio</th><th>Return</th><th>Volatility</th><th>Status</th>
    ${state.categories.map((c) => `<th>${c}</th>`).join("")}
  </tr></thead><tbody>${Object.entries(results).map(([name, result]) => {
    const status = statusFor(name, result.stats.volatility);
    return `<tr><td>${name}</td><td>${pct(result.stats.expectedReturn)}</td><td>${pct(result.stats.volatility)}</td>
    <td class="${status === "In target" ? "pos" : "warn"}">${status}</td>
    ${state.categories.map((c) => `<td>${pct(result.categoryWeights[c] || 0)}</td>`).join("")}</tr>`;
  }).join("")}</tbody>`;
}

function editableCell(value, path, type = "percent") {
  const display = type === "percent" ? (value * 100).toFixed(2) : value;
  return `<input data-path="${path}" data-type="${type}" value="${display}" />`;
}

function renderProfiles() {
  applyVolatilityModel();
  const control = document.querySelector("#volatilityControl");
  const model = state.volatilityModel;
  control.innerHTML = `<div class="volatility-case-layout">
    <div class="percentile-shift-field">
      <label>Volatility Percentile Adjustment</label>
      <div class="percentile-shift-buttons">
        <button type="button" class="percentile-shift-add" data-advisor-percentile-shift="5">Add +5%</button>
        <button type="button" data-advisor-percentile-shift="-5">Subtract -5%</button>
      </div>
    </div>
    <div class="percentile-grid advisor-percentiles">
      ${Object.keys(state.profiles).map((name) => `<div class="percentile-field">
        <label>${name} Volatility Percentile</label>
        <div class="percentile-input">
          <input type="number" min="0" max="100" step="0.5" value="${(model.profiles[name].percentile || 0).toFixed(1)}" data-advisor-volatility-percentile="${escapeHtml(name)}" aria-label="${escapeHtml(name)} volatility percentile" />
          <span>%</span>
        </div>
      </div>`).join("")}
    </div>
  </div>`;

  const allocationPreset = document.querySelector("#allocationPresetSelect");
  if (allocationPreset) allocationPreset.value = selectedAllocationPreset;
  const subAllocationPreset = document.querySelector("#subAllocationPresetSelect");
  if (subAllocationPreset) subAllocationPreset.value = selectedSubAllocationPreset;


  const table = document.querySelector("#profilesTable");
  if (table) {
    table.innerHTML = `<thead><tr><th>Portfolio</th><th>Target Vol Min</th><th>Target Vol Max</th><th>Volatility Percentile</th>
      ${state.categories.flatMap((c) => [`<th>${c} Min</th>`, `<th>${c} Max</th>`]).join("")}
    </tr></thead><tbody>${Object.entries(state.profiles).map(([name, profile]) => `<tr>
      <td>${name}</td>
      <td>${pct(profile.targetVolMin)}</td>
      <td>${pct(profile.targetVolMax)}</td>
      <td>${(state.volatilityModel.profiles[name].percentile || 0).toFixed(1)}%</td>
      ${state.categories.map((c) => `<td>${editableCell(profile.categoryBounds[c].min, `profiles.${name}.categoryBounds.${c}.min`)}</td><td>${editableCell(profile.categoryBounds[c].max, `profiles.${name}.categoryBounds.${c}.max`)}</td>`).join("")}
    </tr>`).join("")}</tbody>`;
  }
  const subTable = document.querySelector("#subConstraintsTable");
  subTable.innerHTML = `<thead><tr><th>Asset</th><th>Category</th><th>Min Weight</th><th>Max Weight</th></tr></thead>
  <tbody>${state.assets.map((asset, i) => `<tr>
      <td class="text">${asset.name}</td>
      <td>${asset.category}</td>
      <td>${editableCell(asset.minWeight, `assets.${i}.minWeight`)}</td>
      <td>${editableCell(asset.maxWeight, `assets.${i}.maxWeight`)}</td>
    </tr>`).join("")}</tbody>`;
}

function assetSourceDisplay(asset) {
  const mapping = asset.sourceMapping || "";
  const usesAverage = /average/i.test(mapping);
  if (usesAverage) return mapping;
  if ((asset.sourceNames || []).length > 1) return asset.sourceNames.join(", ");
  return "";
}

function renderAssets() {
  const yearSelect = document.querySelector("#assumptionYearSelect");
  const select = document.querySelector("#assumptionSetSelect");
  const table = document.querySelector("#assetsTable");
  if (yearSelect) {
    const years = Object.keys(baseData?.assumptionYears || { "2027": {} }).sort();
    yearSelect.innerHTML = years.map((year) => `<option value="${year}" ${year === selectedAssumptionYear ? "selected" : ""}>${year}</option>`).join("");
    yearSelect.value = selectedAssumptionYear;
  }

  if (select && state.assumptionSets) {
    select.disabled = false;
    const names = Object.keys(state.assumptionSets);
    if (!names.includes(selectedAssumptionSet)) selectedAssumptionSet = names[0];
    select.innerHTML = names.map((name) => `<option value="${name}" ${name === selectedAssumptionSet ? "selected" : ""}>${name === "CORE" ? "Average" : name}</option>`).join("");
    select.value = selectedAssumptionSet;
  }

  table.innerHTML = `<thead><tr><th>Asset</th><th>Category</th><th>Source</th><th>Return</th><th>Volatility</th></tr></thead>
  <tbody>${state.assets.map((asset, i) => `<tr>
      <td class="text">${asset.name}</td><td>${asset.category}</td><td class="text">${assetSourceDisplay(asset)}</td>
      <td>${pct(asset.return)}</td>
      <td>${pct(asset.volatility)}</td>
    </tr>`).join("")}</tbody>`;

  renderAssetComparison("#assetComparisonTable");
}

function providerShortName(name) {
  const clean = name.replace(/\s*20\d{2}\s*/i, "").trim();
  const labels = {
    "Asset Allocation Interactive": "AAI",
    "Capital Group": "CG",
    BlackRock: "BR",
    Vanguard: "VG",
  };
  return labels[clean] || clean;
}

function renderAssetComparison(selector = "#assetComparisonTable") {
  const table = document.querySelector(selector);
  if (!table || !state.assumptionSets) return;
  const providers = Object.keys(state.assumptionSets).filter((name) => name !== "CORE");
  const providerHeaders = providers.map((name) => `<th>${providerShortName(name)}</th>`).join("");
  table.innerHTML = `<thead>
    <tr>
      <th rowspan="2">Asset Class</th>
      <th colspan="${providers.length}">Return</th>
      <th colspan="${providers.length}">Volatility</th>
    </tr>
    <tr>${providerHeaders}${providerHeaders}</tr>
  </thead>
  <tbody>${state.assets.map((asset, assetIndex) => `<tr>
    <td class="text">${asset.name}</td>
    ${providers.map((provider) => `<td>${pct(state.assumptionSets[provider][assetIndex].return)}</td>`).join("")}
    ${providers.map((provider) => `<td>${pct(state.assumptionSets[provider][assetIndex].volatility)}</td>`).join("")}
  </tr>`).join("")}</tbody>`;
}

function renderAllocationWeights() {
  const table = document.querySelector("#allocationWeightsTable");
  table.innerHTML = `<thead><tr><th>Allocation</th>${Object.keys(results).map((p) => `<th>${p}</th>`).join("")}</tr></thead>
  <tbody>${state.categories.map((category) => `<tr><td>${category}</td>${Object.values(results).map((result) => `<td>${displayAllocationPct(category, result.categoryWeights[category] || 0)}</td>`).join("")}</tr>`).join("")}</tbody>`;

  const charts = document.querySelector("#allocationPieCharts");
  if (charts) {
    charts.innerHTML = Object.entries(results).map(([profile, result]) => renderPieCard(
      profile,
      state.categories.map((category) => ({
        label: category,
        value: result.categoryWeights[category] || 0,
        color: categoryColor(category),
        displayPct: displayAllocationPct(category, result.categoryWeights[category] || 0),
      }))
    )).join("");
  }
}

function renderWeights() {
  const table = document.querySelector("#weightsTable");
  table.innerHTML = `<thead><tr><th>Asset</th>${Object.keys(results).map((p) => `<th>${p}</th>`).join("")}</tr></thead>
  <tbody>${state.assets.map((asset, i) => `<tr><td>${asset.name}</td>${Object.values(results).map((result) => `<td>${pct(result.weights[i])}</td>`).join("")}</tr>`).join("")}</tbody>`;

  const charts = document.querySelector("#sleevePieCharts");
  if (charts) {
    charts.innerHTML = Object.entries(results).map(([profile, result]) => renderPieCard(
      profile,
      state.assets.map((asset, index) => ({
        label: asset.name,
        value: result.weights[index] || 0,
        color: assetColor(asset, index),
      })),
      { variant: "sleeve" }
    )).join("");
  }
}

const largeCapFundSplit = {
  IVV: 0.75,
  SPYM: 0.125,
  VOO: 0.125,
};

const internationalFundSplit = {
  IEFA: 0.25,
  FENI: 0.25,
  AVDE: 0.25,
  QINT: 0.25,
};

function fundModelRows(providerName) {
  return state.fundModels?.providers?.[providerName] || [];
}

function targetWeightsByAsset(result) {
  const targets = {};
  state.assets.forEach((asset, index) => {
    targets[asset.name] = result.weights[index] || 0;
  });
  return targets;
}

function buildFundCandidates(rows) {
  const largeTickers = Object.keys(largeCapFundSplit);
  const internationalTickers = Object.keys(internationalFundSplit);
  const largeRows = rows.filter((row) => largeTickers.includes(row.ticker));
  const internationalRows = rows.filter((row) => internationalTickers.includes(row.ticker));
  const candidates = rows
    .filter((row) => !largeTickers.includes(row.ticker))
    .filter((row) => !internationalTickers.includes(row.ticker))
    .filter((row) => Object.values(row.exposures || {}).some((value) => value > 0))
    .map((row) => ({
      id: row.ticker,
      ticker: row.ticker,
      section: row.section,
      category: String(row.section || "").toLowerCase().startsWith("fixed income") ? "Fixed Income" : "Equity",
      exposures: row.exposures || {},
      split: null,
    }));

  if (internationalRows.length) {
    const exposures = {};
    state.assets.forEach((asset) => {
      const values = internationalRows
        .map((row) => row.exposures?.[asset.name])
        .filter((value) => Number.isFinite(value));
      if (values.length) exposures[asset.name] = values.reduce((sum, value) => sum + value, 0) / values.length;
    });
    candidates.unshift({
      id: "International Blend",
      ticker: "International Blend",
      section: internationalRows[0].section,
      category: "Equity",
      exposures,
      split: internationalFundSplit,
    });
  }

  if (largeRows.length) {
    const exposures = {};
    state.assets.forEach((asset) => {
      const values = largeRows
        .map((row) => row.exposures?.[asset.name])
        .filter((value) => Number.isFinite(value));
      if (values.length) exposures[asset.name] = values.reduce((sum, value) => sum + value, 0) / values.length;
    });
    candidates.unshift({
      id: "Large Cap Blend",
      ticker: "Large Cap Blend",
      section: largeRows[0].section,
      category: "Equity",
      exposures,
      split: largeCapFundSplit,
    });
  }

  return candidates;
}

function optimizeFundGroup(candidates, targets, category, categoryTarget) {
  const groupCandidates = candidates.filter((candidate) => candidate.category === category);
  if (!groupCandidates.length || categoryTarget <= 0) return [];
  const assetNames = state.assets
    .filter((asset) => asset.category === category)
    .map((asset) => asset.name);
  if (!assetNames.length) return [];

  const matrix = groupCandidates.map((candidate) => (
    assetNames.map((assetName) => candidate.exposures?.[assetName] || 0)
  ));
  const mins = groupCandidates.map(() => (category === "Fixed Income" ? 0.10 : 0));
  const caps = groupCandidates.map(() => (category === "Fixed Income" ? 0.40 : 1));
  const targetVector = assetNames.map((assetName) => targets[assetName] || 0);
  const gradientFor = (weights) => {
    const actual = assetNames.map((_, assetIndex) => (
      categoryTarget * weights.reduce((sum, weight, candidateIndex) => sum + weight * matrix[candidateIndex][assetIndex], 0)
    ));
    return groupCandidates.map((_, candidateIndex) => {
      let gradient = 0;
      for (let assetIndex = 0; assetIndex < assetNames.length; assetIndex += 1) {
        gradient += 2 * categoryTarget * matrix[candidateIndex][assetIndex] * (actual[assetIndex] - targetVector[assetIndex]);
      }
      return -gradient;
    });
  };

  const starts = [
    Array(groupCandidates.length).fill(1 / groupCandidates.length),
    ...groupCandidates.map((_, index) => {
      const weights = Array(groupCandidates.length).fill(0);
      weights[index] = 1;
      return weights;
    }),
  ];
  const score = (weights) => {
    const actual = assetNames.map((_, assetIndex) => (
      categoryTarget * weights.reduce((sum, weight, candidateIndex) => sum + weight * matrix[candidateIndex][assetIndex], 0)
    ));
    return actual.reduce((sum, value, assetIndex) => sum + Math.pow(value - targetVector[assetIndex], 2), 0);
  };
  let best = null;
  starts.forEach((start) => {
    const weights = optimizeCappedProjected(start, gradientFor, caps, mins, 480, 0.28);
    const currentScore = score(weights);
    if (!best || currentScore < best.score) best = { weights, score: currentScore };
  });

  return groupCandidates.map((candidate, index) => ({
    candidate,
    weight: (best.weights[index] || 0) * categoryTarget,
  }));
}

function optimizeFundCandidates(candidates, targets, categoryTargets) {
  return [
    ...optimizeFundGroup(candidates, targets, "Equity", categoryTargets.Equity || 0),
    ...optimizeFundGroup(candidates, targets, "Fixed Income", categoryTargets["Fixed Income"] || 0),
  ];
}

function calculateFundModel(providerName, result) {
  const rows = fundModelRows(providerName);
  const targets = targetWeightsByAsset(result);
  const allocations = {};
  const unresolved = [];
  rows.forEach((row) => {
    allocations[row.ticker] = 0;
  });

  const candidates = buildFundCandidates(rows);
  const candidateWeights = optimizeFundCandidates(candidates, targets, result.categoryWeights || {});
  candidateWeights.forEach(({ candidate, weight }) => {
    if (candidate.split) {
      Object.entries(candidate.split).forEach(([ticker, split]) => {
        if (Object.prototype.hasOwnProperty.call(allocations, ticker)) {
          allocations[ticker] += weight * split;
        }
      });
    } else if (Object.prototype.hasOwnProperty.call(allocations, candidate.ticker)) {
      allocations[candidate.ticker] += weight;
    }
  });

  state.assets.forEach((asset) => {
    if (asset.name === "Cash") return;
    const target = targets[asset.name] || 0;
    if (target <= 0.0000001) return;
    const hasExposure = candidates.some((candidate) => (candidate.exposures?.[asset.name] || 0) > 0);
    if (!hasExposure) {
      unresolved.push({ asset: asset.name, value: target });
    }
  });

  if (targets.Cash) allocations.Cash = (allocations.Cash || 0) + targets.Cash;

  const actualExposures = {};
  state.assets.forEach((asset) => {
    actualExposures[asset.name] = asset.name === "Cash" ? (allocations.Cash || 0) : 0;
  });
  rows.forEach((row) => {
    const fundWeight = allocations[row.ticker] || 0;
    Object.entries(row.exposures || {}).forEach(([assetName, exposure]) => {
      actualExposures[assetName] = (actualExposures[assetName] || 0) + fundWeight * exposure;
    });
  });
  const actualCategoryWeights = {
    Equity: Object.entries(actualExposures).reduce((sum, [assetName, value]) => {
      const asset = state.assets.find((row) => row.name === assetName);
      return asset?.category === "Equity" ? sum + value : sum;
    }, 0),
    "Fixed Income": Object.entries(actualExposures).reduce((sum, [assetName, value]) => {
      const asset = state.assets.find((row) => row.name === assetName);
      return asset?.category === "Fixed Income" ? sum + value : sum;
    }, 0),
    Alternatives: Object.entries(actualExposures).reduce((sum, [assetName, value]) => {
      const asset = state.assets.find((row) => row.name === assetName);
      return asset?.category === "Alternatives" ? sum + value : sum;
    }, 0),
    Cash: allocations.Cash || 0,
  };

  return { allocations, actualExposures, actualCategoryWeights, targets, unresolved };
}

function fundModelHtml(providerName, includeHeading = false) {
  const rows = fundModelRows(providerName);
  const profileNames = Object.keys(results);
  const models = Object.fromEntries(profileNames.map((profile) => [
    profile,
    calculateFundModel(providerName, results[profile]),
  ]));
  const grouped = [];
  let lastSection = "";
  rows.forEach((row) => {
    if (row.section !== lastSection) {
      lastSection = row.section;
      grouped.push({ type: "section", label: row.section });
    }
    grouped.push({ type: "fund", row });
  });
  grouped.push({ type: "section", label: "Cash or Alternative" });
  grouped.push({ type: "cash", row: { ticker: "Cash", section: "Cash or Alternative", exposures: { Cash: 1 } } });

  const fundRows = grouped.map((item) => {
    if (item.type === "section") {
      const totals = profileNames.map((profile) => {
        if (item.label === "Cash or Alternative") return models[profile].allocations.Cash || 0;
        const sectionTotal = rows
          .filter((row) => row.section === item.label)
          .reduce((sum, row) => sum + (models[profile].allocations[row.ticker] || 0), 0);
        return sectionTotal;
      });
      return `<tr class="fund-section-row"><td>${item.label}</td>${totals.map((value) => `<td>${pct(value)}</td>`).join("")}</tr>`;
    }
    const row = item.row;
    return `<tr>
      <td class="text fund-ticker">${row.ticker}</td>
      ${profileNames.map((profile) => `<td>${pct(models[profile].allocations[row.ticker] || 0)}</td>`).join("")}
    </tr>`;
  }).join("");

  const checkAssets = state.assets.filter((asset) => {
    const hasDiff = profileNames.some((profile) => (
      Math.abs((models[profile].actualExposures[asset.name] || 0) - (models[profile].targets[asset.name] || 0)) > 0.0025
    ));
    const hasTarget = profileNames.some((profile) => (models[profile].targets[asset.name] || 0) > 0.0005);
    return hasTarget && hasDiff;
  });
  const checkRows = checkAssets.map((asset) => `<tr>
    <td class="text">${asset.name}</td>
    ${profileNames.map((profile) => {
      const target = models[profile].targets[asset.name] || 0;
      const actual = models[profile].actualExposures[asset.name] || 0;
      const diff = actual - target;
      return `<td class="${Math.abs(diff) > 0.0025 ? "warn" : "pos"}">${pct(diff)}</td>`;
    }).join("")}
  </tr>`).join("");
  const workbookWarnings = state.fundModels?.warnings || [];
  const unresolvedWarnings = profileNames.flatMap((profile) => (
    models[profile].unresolved.map((item) => `${profile}: ${item.asset} target ${pct(item.value)} has no mapped fund exposure.`)
  ));
  const warningHtml = [...workbookWarnings, ...unresolvedWarnings].length
    ? `<div class="fund-warning"><strong>Mapping Notes</strong>${[...workbookWarnings, ...unresolvedWarnings].map((warning) => `<span>${escapeHtml(warning)}</span>`).join("")}</div>`
    : "";

  return `
    ${includeHeading ? `<h3 class="print-section-heading">${providerName}</h3>` : ""}
    <div class="table-wrap">
      <table class="fund-model-table">
        <thead><tr><th>Ticker</th>${profileNames.map((profile) => `<th>${profile}</th>`).join("")}</tr></thead>
        <tbody>${fundRows}</tbody>
      </table>
    </div>
    ${checkRows ? `<div class="fund-check">
      <div class="panel-title">Exposure Difference Check</div>
      <div class="table-wrap">
        <table><thead><tr><th>Asset</th>${profileNames.map((profile) => `<th>${profile}</th>`).join("")}</tr></thead><tbody>${checkRows}</tbody></table>
      </div>
    </div>` : ""}
    ${warningHtml}
  `;
}

function renderFundModelPrintContent() {
  const box = document.querySelector("#fundModelPrintContent");
  if (!box) return;
  const providers = Object.keys(state.fundModels?.providers || {});
  box.innerHTML = providers.map((provider) => (
    `<div class="print-provider-section">${fundModelHtml(provider, true)}</div>`
  )).join("");
}

function renderFundModels() {
  const box = document.querySelector("#fundModelContent");
  if (!box) return;
  const providers = Object.keys(state.fundModels?.providers || {});
  if (!providers.length) {
    box.innerHTML = `<p class="frontier-note">No fund mapping data found. Add Fund Mapping.xlsx to the inputs folder and refresh the model.</p>`;
    return;
  }
  if (!providers.includes(selectedFundProvider)) selectedFundProvider = providers[0];
  document.querySelectorAll(".fund-tab").forEach((button) => {
    button.classList.toggle("active", button.dataset.fundProvider === selectedFundProvider);
  });
  box.innerHTML = fundModelHtml(selectedFundProvider);
  renderFundModelPrintContent();
}

function pieSlicePath(cx, cy, radius, startAngle, endAngle) {
  const start = {
    x: cx + radius * Math.cos(startAngle),
    y: cy + radius * Math.sin(startAngle),
  };
  const end = {
    x: cx + radius * Math.cos(endAngle),
    y: cy + radius * Math.sin(endAngle),
  };
  const largeArc = endAngle - startAngle > Math.PI ? 1 : 0;
  return `M ${cx} ${cy} L ${start.x.toFixed(3)} ${start.y.toFixed(3)} A ${radius} ${radius} 0 ${largeArc} 1 ${end.x.toFixed(3)} ${end.y.toFixed(3)} Z`;
}

function pieSliceMarkup(item, total, startAngle, endAngle) {
  const displayPct = item.displayPct || pct(item.value);
  const isFull = item.value / total > 0.999;
  const shape = isFull
    ? `<circle cx="62" cy="62" r="48" fill="${item.color}"></circle>`
    : `<path d="${pieSlicePath(62, 62, 48, startAngle, endAngle)}" fill="${item.color}"></path>`;
  const midAngle = isFull ? -Math.PI / 2 : (startAngle + endAngle) / 2;
  const anchorX = 62 + 34 * Math.cos(midAngle);
  const anchorY = 62 + 34 * Math.sin(midAngle);
  const tooltipW = 112;
  const tooltipH = 34;
  const tooltipX = Math.max(2, Math.min(124 - tooltipW - 2, anchorX - tooltipW / 2));
  const tooltipY = Math.max(2, Math.min(124 - tooltipH - 2, anchorY < 62 ? anchorY + 10 : anchorY - tooltipH - 10));
  const label = escapeHtml(item.label);
  const shortLabel = label.length > 28 ? `${label.slice(0, 25)}...` : label;
  return `<g class="pie-slice" tabindex="0" role="button" aria-label="${label}: ${displayPct}" data-tooltip-title="${label}" data-tooltip-body="${displayPct}">
    ${shape}
    <g class="pie-tooltip" transform="translate(${tooltipX.toFixed(1)}, ${tooltipY.toFixed(1)})">
      <rect x="0" y="0" width="${tooltipW}" height="${tooltipH}" rx="3"></rect>
      <text x="7" y="14">${shortLabel}</text>
      <text x="7" y="27">${displayPct}</text>
    </g>
  </g>`;
}

function renderPieCard(title, items, options = {}) {
  const visible = items.filter((item) => item.value > 0.0005);
  const total = visible.reduce((sum, item) => sum + item.value, 0);
  if (!visible.length || total <= 0) {
    return `<div class="pie-card"><div class="pie-title">${title}</div><div class="pie-empty">No allocation</div></div>`;
  }
  let angle = -Math.PI / 2;
  const slices = visible.map((item) => {
    const nextAngle = angle + (item.value / total) * Math.PI * 2;
    const path = pieSliceMarkup(item, total, angle, nextAngle);
    angle = nextAngle;
    return path;
  }).join("");
  return `<div class="pie-card">
    <div class="pie-title">${title}</div>
    <div class="pie-content">
      <svg viewBox="0 0 124 124" role="img" aria-label="${title} allocation pie chart">
        ${slices}
        <circle cx="62" cy="62" r="48" fill="none" stroke="${chartTheme.surface}" stroke-width="1.5"></circle>
      </svg>
      <div class="pie-legend">
        ${options.variant === "sleeve"
          ? visible
            .sort((a, b) => b.value - a.value)
            .map((item) => `<div class="sleeve-row">
              <div class="sleeve-row-label"><i style="--pie-color:${item.color}"></i><span>${item.label}</span><strong>${item.displayPct || pct(item.value)}</strong></div>
              <div class="sleeve-bar"><span style="--pie-color:${item.color}; width:${Math.max(item.value * 100, 1).toFixed(2)}%"></span></div>
            </div>`).join("")
          : visible.map((item) => `<span><i style="--pie-color:${item.color}"></i>${item.label} <strong>${item.displayPct || pct(item.value)}</strong></span>`).join("")}
      </div>
    </div>
  </div>`;
}

function renderAllocationSummaryCard(profileName, result, profile, options = {}) {
  const percentile = state.volatilityModel?.profiles?.[profileName]?.percentile ?? "";
  const items = state.categories
    .map((category) => ({
      label: category,
      value: result.categoryWeights[category] || 0,
      color: categoryColor(category),
      displayPct: displayAllocationPct(category, result.categoryWeights[category] || 0),
    }))
    .filter((item) => item.value > 0.0005);
  const total = items.reduce((sum, item) => sum + item.value, 0) || 1;
  let angle = -Math.PI / 2;
  const slices = items.map((item) => {
    const nextAngle = angle + (item.value / total) * Math.PI * 2;
    const path = pieSliceMarkup(item, total, angle, nextAngle);
    angle = nextAngle;
    return path;
  }).join("");

  return `<div class="pie-card allocation-summary-card ${options.variant === "client" ? "client-summary-card" : ""}">
    <div class="pie-title">Allocation Weights</div>
    <div class="allocation-summary-layout">
      <div class="allocation-context">
        <div class="allocation-context-box">
          <span>Portfolio</span>
          <strong class="allocation-profile">${profileName}</strong>
        </div>
        ${options.variant === "client" ? "" : `<div class="allocation-context-box">
          <span>Volatility Percentile</span>
          <strong>${Number(percentile).toFixed(0)}th</strong>
          <span class="allocation-target-label">Target Volatility</span>
          <strong>${pct(profile.targetVolMin)} - ${pct(profile.targetVolMax)}</strong>
        </div>`}
      </div>
      <div class="allocation-pie-block">
        <svg viewBox="0 0 124 124" role="img" aria-label="${profileName} allocation pie chart">
          ${slices}
          <circle cx="62" cy="62" r="48" fill="none" stroke="${chartTheme.surface}" stroke-width="1.5"></circle>
        </svg>
        <div class="allocation-summary-list">
          ${items.map((item) => `<div style="--pie-color:${item.color}">
            <span><i style="--pie-color:${item.color}"></i>${item.label}</span>
            <strong>${item.displayPct || pct(item.value)}</strong>
          </div>`).join("")}
        </div>
      </div>
    </div>
  </div>`;
}

function renderMvoControls() {
  const select = document.querySelector("#mvoProfileSelect");
  if (!select) return;
  const profileNames = Object.keys(state.profiles);
  if (!profileNames.includes(selectedMvoProfile)) selectedMvoProfile = profileNames[0];
  select.innerHTML = profileNames.map((name) => `<option value="${name}" ${name === selectedMvoProfile ? "selected" : ""}>${name}</option>`).join("");
  select.value = selectedMvoProfile;
  select.onchange = () => {
    selectedMvoProfile = select.value;
    renderMvo();
  };
}

function selectedMvoDisplayResult(profileName, baseResult, frontier) {
  if (!isFullyUnconstrainedPreset()) return baseResult;
  const profile = state.profiles[profileName];
  const rows = frontier
    .filter((point) => point?.weights && point?.stats)
    .sort((a, b) => a.stats.volatility - b.stats.volatility);
  if (!rows.length) return baseResult;

  const candidates = [...rows];
  for (let i = 0; i < rows.length - 1; i += 1) {
    const left = rows[i];
    const right = rows[i + 1];
    const lo = Math.min(left.stats.volatility, right.stats.volatility);
    const hi = Math.max(left.stats.volatility, right.stats.volatility);
    if (hi < profile.targetVolMin || lo > profile.targetVolMax) continue;
    for (let step = 1; step < 12; step += 1) {
      const mix = step / 12;
      const weights = left.weights.map((weight, index) => weight * (1 - mix) + right.weights[index] * mix);
      const total = weights.reduce((sum, weight) => sum + weight, 0) || 1;
      const normalized = weights.map((weight) => weight / total);
      candidates.push({
        weights: normalized,
        stats: portfolioStats(normalized, state.assets, state.correlation),
      });
    }
  }

  const inTarget = candidates.filter((point) => (
    point.stats.volatility >= profile.targetVolMin - 1e-8
    && point.stats.volatility <= profile.targetVolMax + 1e-8
  ));
  const targetMid = (profile.targetVolMin + profile.targetVolMax) / 2;
  const chosen = (inTarget.length ? inTarget : candidates).reduce((best, point) => {
    if (!best) return point;
    if (inTarget.length) return point.stats.expectedReturn > best.stats.expectedReturn ? point : best;
    const bestGap = Math.abs(best.stats.volatility - targetMid);
    const pointGap = Math.abs(point.stats.volatility - targetMid);
    if (pointGap < bestGap - 1e-8) return point;
    if (Math.abs(pointGap - bestGap) <= 1e-8 && point.stats.expectedReturn > best.stats.expectedReturn) return point;
    return best;
  }, null);

  return {
    ...baseResult,
    profileName,
    weights: chosen.weights,
    categoryWeights: categoryWeightsFromWeights(chosen.weights),
    stats: chosen.stats,
  };
}

function renderMvo() {
  renderMvoControls();
  if (!frontierResult) return;
  const baseSelected = results[selectedMvoProfile];
  if (!baseSelected) return;
  const profile = state.profiles[selectedMvoProfile];
  if (frontierResult.error) {
    renderMvoSelectedStatus(
      selectedMvoProfile,
      baseSelected,
      selectedRangeStatus(baseSelected, selectedMvoProfile)
    );
    document.querySelector("#frontierChart").innerHTML = `<p class="frontier-note">The MVO chart could not run. Check that Asset Assumptions have valid return and volatility numbers.</p>`;
    document.querySelector("#mvoWeightCharts").innerHTML = [
      renderAllocationSummaryCard(selectedMvoProfile, baseSelected, profile),
      renderPieCard(
        "Sub-Sleeve Weights",
        state.assets.map((asset, index) => ({
          label: asset.name,
          value: baseSelected.weights[index] || 0,
          color: assetColor(asset, index),
        })),
        { variant: "sleeve" }
      ),
    ].join("");
    document.querySelector("#mvoConstraints").innerHTML = "";
    return;
  }
  const selected = selectedMvoDisplayResult(selectedMvoProfile, baseSelected, frontierResult.frontier);
  renderMvoSelectedStatus(selectedMvoProfile, selected, selectedRangeStatus(selected, selectedMvoProfile));

  const charts = document.querySelector("#mvoWeightCharts");
  charts.innerHTML = [
    renderAllocationSummaryCard(selectedMvoProfile, selected, profile),
    renderPieCard(
      "Sub-Sleeve Weights",
      state.assets.map((asset, index) => ({
        label: asset.name,
        value: selected.weights[index] || 0,
        color: assetColor(asset, index),
      })),
      { variant: "sleeve" }
    ),
  ].join("");

  renderFrontierChart(selected, frontierResult.frontier, frontierResult.assetPoints, profile);
}

function renderClientPortfolioControls() {
  const peSelect = document.querySelector("#clientOverallVolatilityCaseSelect");
  const rateSelect = document.querySelector("#clientOverallInterestRateSelect");
  if (peSelect) {
    peSelect.innerHTML = Object.keys(volatilityCases).map((name) => `<option value="${name}" ${name === selectedVolatilityCase ? "selected" : ""}>${name}</option>`).join("");
    peSelect.value = selectedVolatilityCase;
  }
  if (rateSelect) {
    rateSelect.innerHTML = Object.keys(interestRateMultipliers).map((name) => `<option value="${name}" ${name === selectedInterestRateCase ? "selected" : ""}>${name}</option>`).join("");
    rateSelect.value = selectedInterestRateCase;
  }
}

function renderProviderLogoPanel() {
  const providers = [
    { name: "BlackRock", className: "blackrock", src: "./assets/logo-blackrock.png" },
    { name: "Capital Group", className: "capital-group", src: "./assets/logo-capital-group.png" },
    { name: "Invesco", className: "invesco", src: "./assets/logo-invesco.png" },
    { name: "JPM", className: "jpm", src: "./assets/logo-jpm.png" },
    { name: "Vanguard", className: "vanguard", src: "./assets/logo-vanguard.png" },
  ];
  return `<div class="provider-logo-panel ${showProviderLogoPanel ? "" : "collapsed"}" aria-hidden="${showProviderLogoPanel ? "false" : "true"}">
    ${providers.map((provider) => `<div class="provider-logo-card ${provider.className}" aria-label="${provider.name} assumption provider logo"><img src="${provider.src}?v=20260828-mc-distribution-select-v1" alt="${provider.name}" loading="lazy" /></div>`).join("")}
  </div>`;
}

function renderBenchmarkVolatilityStrip(targetSelector, model) {
  const target = document.querySelector(targetSelector);
  if (!target) return;
  if (!model?.sp || !model?.agg) {
    target.innerHTML = "";
    return;
  }
  const toggleId = targetSelector.includes("client") ? "clientToggleProviderLogos" : "toggleProviderLogos";
  target.innerHTML = `
    <div class="benchmark-vol-cluster">
      <div class="benchmark-vol-row">
        <div class="benchmark-vol-card compact">
          <span>10yr Volatility Assumption</span>
          <div class="benchmark-vol-values">
            <strong>S&amp;P 500: ${pct(model.sp.volatility)}</strong>
            <strong>AGG: ${pct(model.agg.volatility)}</strong>
          </div>
        </div>
        <button type="button" id="${toggleId}" class="icon-toggle provider-toggle" aria-expanded="${showProviderLogoPanel}" aria-label="${showProviderLogoPanel ? "Hide assumption provider logos" : "Show assumption provider logos"}">${showProviderLogoPanel ? "-" : "+"}</button>
      </div>
      ${renderProviderLogoPanel()}
    </div>`;
}
function renderClientPortfolio() {
  renderClientPortfolioControls();
  renderPeValuationChart();
  const cards = document.querySelector("#clientAllocationPieCharts");
  const chart = document.querySelector("#clientFrontierChart");
  if (!cards || !chart) return;
  const model = calculateClientOverallAllocation();
  if (!model) {
    cards.innerHTML = "";
    chart.innerHTML = `<p class="frontier-note">Broad allocation needs Equity, Fixed Income, S&amp;P 500, and AGG assumptions.</p>`;
    return;
  }

  renderBenchmarkVolatilityStrip("#clientBenchmarkVolatilityAssumptions", model);
  cards.innerHTML = renderOverallAllocationCards(model);

  const width = 860;
  const height = 430;
  const pad = { left: 66, right: 36, top: 38, bottom: 62 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;
  const subAssetPoints = state.assets.map((asset, index) => ({ asset, index, volatility: asset.volatility, expectedReturn: asset.return }));
  const plotted = [
    ...model.broadCurve.map((point) => ({ x: point.volatility, y: point.expectedReturn })),
    ...model.blendPoints.map((point) => ({ x: point.volatility, y: point.expectedReturn })),
    ...model.rows.map((row) => ({ x: (row.displayPoint || row.chosen.stats).volatility, y: (row.displayPoint || row.chosen.stats).expectedReturn })),
    ...subAssetPoints.map((point) => ({ x: point.volatility, y: point.expectedReturn })),
  ];
  const minVol = Math.min(...plotted.map((point) => point.x));
  const maxVol = Math.max(...plotted.map((point) => point.x));
  const minReturn = Math.min(...plotted.map((point) => point.y));
  const maxReturn = Math.max(...plotted.map((point) => point.y));
  const xMin = Math.max(0, minVol - (maxVol - minVol) * 0.04);
  const xMax = maxVol + (maxVol - minVol) * 0.05;
  const yMin = Math.max(0, minReturn - (maxReturn - minReturn) * 0.12);
  const yMax = maxReturn + (maxReturn - minReturn) * 0.14;
  const xScale = (value) => pad.left + ((value - xMin) / Math.max(xMax - xMin, 1e-8)) * plotW;
  const yScale = (value) => pad.top + (1 - ((value - yMin) / Math.max(yMax - yMin, 1e-8))) * plotH;
  const xTicks = Array.from({ length: 6 }, (_, i) => xMin + ((xMax - xMin) * i) / 5);
  const yTicks = Array.from({ length: 6 }, (_, i) => yMin + ((yMax - yMin) * i) / 5);
  const pathFor = (points) => points.map((point, index) => `${index ? "L" : "M"} ${xScale(point.volatility).toFixed(1)} ${yScale(point.expectedReturn).toFixed(1)}`).join(" ");
  const broadPath = pathFor(model.broadCurve);
  const blendPath = pathFor(model.blendPoints);
  const trianglePoints = (x, y, size = 7) => `${x.toFixed(1)},${(y - size).toFixed(1)} ${(x - size).toFixed(1)},${(y + size).toFixed(1)} ${(x + size).toFixed(1)},${(y + size).toFixed(1)}`;
  const clipId = `client-frontier-clip-${Math.abs(seedFromString(`${selectedClientProfile}-${selectedVolatilityCase}-${selectedInterestRateCase}`, 1))}`;
  const tooltipPosition = (x, y, tooltipW = 190, tooltipH = 48) => ({
    x: x + tooltipW + 16 > width - pad.right ? x - tooltipW - 14 : x + 12,
    y: Math.max(pad.top + 8, Math.min(y - 34, height - pad.bottom - tooltipH - 8)),
  });

  chart.innerHTML = `<div class="frontier-chart-grid">
  <div class="asset-color-legend side-legend">
    <div class="legend-heading">Asset Legend</div>
    ${state.assets.map((asset, index) => `<span tabindex="0" role="button" data-frontier-asset="${escapeHtml(asset.name)}"><i style="--asset-color:${assetColor(asset, index)}"></i>${asset.name}</span>`).join("")}
  </div>
  <svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Client overall allocation risk return chart">
    <rect x="0" y="0" width="${width}" height="${height}" fill="${chartTheme.surface}"></rect>
    <defs><clipPath id="${clipId}"><rect x="${pad.left}" y="${pad.top}" width="${plotW}" height="${plotH}"></rect></clipPath></defs>
    <rect x="${pad.left}" y="${pad.top}" width="${plotW}" height="${plotH}" fill="${chartTheme.plot}" stroke="${chartTheme.border}"></rect>
    ${yTicks.map((tick) => `<line x1="${pad.left}" y1="${yScale(tick)}" x2="${width - pad.right}" y2="${yScale(tick)}" stroke="${chartTheme.grid}"></line><text x="${pad.left - 12}" y="${yScale(tick) + 4}" text-anchor="end" class="frontier-axis">${pct(tick)}</text>`).join("")}
    ${xTicks.map((tick) => `<line x1="${xScale(tick)}" y1="${pad.top}" x2="${xScale(tick)}" y2="${height - pad.bottom}" stroke="${chartTheme.gridLight}"></line><text x="${xScale(tick)}" y="${height - 26}" text-anchor="middle" class="frontier-axis">${pct(tick)}</text>`).join("")}
    <path d="${broadPath}" fill="none" stroke="#3d5568" stroke-width="2.4" stroke-linecap="round"></path>
    <path d="${blendPath}" fill="none" stroke="#b98256" stroke-width="2" stroke-dasharray="5 5" stroke-linecap="round"></path>
    ${model.blendPoints.map((point) => `<g class="benchmark-point" tabindex="0" role="button" data-tooltip-title="${point.label}" data-tooltip-body="S&amp;P ${pct(point.spWeight)} | AGG ${pct(point.aggWeight)}"><circle cx="${xScale(point.volatility).toFixed(1)}" cy="${yScale(point.expectedReturn).toFixed(1)}" r="4.8" fill="${chartTheme.surface}" stroke="#b98256" stroke-width="2"></circle></g>`).join("")}
    ${subAssetPoints.map((point) => {
      const x = xScale(point.volatility);
      const y = yScale(point.expectedReturn);
      const tooltip = tooltipPosition(x, y);
      return `<g class="asset-point" tabindex="0" role="button" data-asset-name="${escapeHtml(point.asset.name)}" data-tooltip-title="${escapeHtml(point.asset.name)}" data-tooltip-body="Return ${pct(point.expectedReturn)} | Vol ${pct(point.volatility)}">
        <polygon points="${trianglePoints(x, y, 6)}" fill="${assetColor(point.asset, point.index)}" stroke="#101820" stroke-width="1.1"></polygon>
        <g class="asset-tooltip" transform="translate(${tooltip.x.toFixed(1)}, ${tooltip.y.toFixed(1)})">
          <rect x="0" y="0" width="190" height="48" rx="3"></rect>
          <text x="10" y="18">${escapeHtml(point.asset.name)}</text>
          <text x="10" y="36">Return ${pct(point.expectedReturn)} | Vol ${pct(point.volatility)}</text>
        </g>
      </g>`;
    }).join("")}
    <g class="benchmark-point" tabindex="0" role="button" data-tooltip-title="AGG" data-tooltip-body="Return ${pct(model.agg.return)} | Vol ${pct(model.agg.volatility)}"><rect x="${(xScale(model.agg.volatility) - 6).toFixed(1)}" y="${(yScale(model.agg.return) - 6).toFixed(1)}" width="12" height="12" fill="#8a8f98" stroke="#101820" stroke-width="1.2"></rect></g>
    <g class="benchmark-point" tabindex="0" role="button" data-tooltip-title="S&amp;P 500" data-tooltip-body="Return ${pct(model.sp.return)} | Vol ${pct(model.sp.volatility)}"><rect x="${(xScale(model.sp.volatility) - 6).toFixed(1)}" y="${(yScale(model.sp.return) - 6).toFixed(1)}" width="12" height="12" fill="#101820" stroke="#101820" stroke-width="1.2"></rect></g>
    ${model.rows.map((row) => {
      const point = row.displayPoint || row.chosen.stats;
      return `<g class="selected-point" tabindex="0" role="button" data-tooltip-title="${row.profile}" data-tooltip-body="${overallCategoryTooltip(row.categoryWeights)}"><circle cx="${xScale(point.volatility).toFixed(1)}" cy="${yScale(point.expectedReturn).toFixed(1)}" r="6.2" fill="#00a95a" stroke="#101820" stroke-width="1.8"></circle></g>`;
    }).join("")}
    <g transform="translate(${pad.left + 4}, 16)">
      <line x1="0" y1="0" x2="26" y2="0" stroke="#3d5568" stroke-width="2.4"></line><text x="34" y="4" class="frontier-axis">Efficient Frontier</text>
      <line x1="206" y1="0" x2="232" y2="0" stroke="#b98256" stroke-width="2" stroke-dasharray="5 5"></line><text x="240" y="4" class="frontier-axis">S&amp;P/AGG blend</text>
      <circle cx="398" cy="0" r="6" fill="#00a95a" stroke="#101820" stroke-width="1.5"></circle><text x="412" y="4" class="frontier-axis">Targets</text>
      <polygon points="548,-7 541,7 555,7" fill="#3d5568" stroke="#101820" stroke-width="1"></polygon><text x="564" y="4" class="frontier-axis">Sub-assets</text>
    </g>
    <text x="${width / 2}" y="${height - 6}" text-anchor="middle" class="frontier-axis">Annualized volatility</text>
    <text x="16" y="${height / 2}" text-anchor="middle" transform="rotate(-90 16 ${height / 2})" class="frontier-axis">Compound return</text>
  </svg></div>`;
}
function benchmarkBlendStats(spWeight, sp, agg) {
  const aggWeight = 1 - spWeight;
  return {
    spWeight,
    aggWeight,
    expectedReturn: spWeight * sp.return + aggWeight * agg.return,
    volatility: spWeight * sp.volatility + aggWeight * agg.volatility,
  };
}

function overallEligibleAssetIndexes() {
  return state.assets
    .map((asset, index) => ({ asset, index }))
    .filter((row) => ["Equity", "Fixed Income"].includes(row.asset.category))
    .map((row) => row.index);
}

function overallDisplayAssetPoints() {
  return state.assets.map((asset, index) => {
    const weights = Array(state.assets.length).fill(0);
    weights[index] = 1;
    return { asset, weights, stats: portfolioStats(weights, state.assets, state.correlation) };
  });
}

function overallFrontierSignature() {
  const indexes = overallEligibleAssetIndexes();
  return JSON.stringify({
    assets: indexes.map((index) => {
      const asset = state.assets[index];
      return [asset.name, asset.category, asset.return, asset.volatility];
    }),
    correlation: indexes.map((i) => indexes.map((j) => state.correlation[i][j])),
  });
}

function getOverallSubAssetFrontier() {
  const indexes = overallEligibleAssetIndexes();
  const signature = overallFrontierSignature();
  if (overallFrontierCache?.signature === signature) return overallFrontierCache.value;
  const value = calculateEfficientFrontier(indexes);
  overallFrontierCache = { signature, value };
  return value;
}

const fixedPortfolioTargets = [
  { label: "90/10", equityWeight: 0.90 },
  { label: "80/20", equityWeight: 0.80 },
  { label: "70/30", equityWeight: 0.70 },
  { label: "60/40", equityWeight: 0.60 },
];
const fixedPortfolioSleeveCap = 0.25;

function projectToFixedMix(values, equityPositions, fixedIncomePositions, equityWeight) {
  const out = Array(values.length).fill(0);
  const projectGroup = (positions, target) => {
    if (!positions.length || target <= 0) return;
    const normalized = positions.map((position) => values[position] / target);
    const projected = projectToCappedSimplex(
      normalized,
      positions.map(() => fixedPortfolioSleeveCap)
    );
    positions.forEach((position, index) => {
      out[position] = projected[index] * target;
    });
  };
  projectGroup(equityPositions, equityWeight);
  projectGroup(fixedIncomePositions, 1 - equityWeight);
  return out;
}

function optimizeFixedMix(target) {
  const sourceIndexes = overallEligibleAssetIndexes();
  const assets = sourceIndexes.map((index) => state.assets[index]);
  const correlation = sourceIndexes.map((i) => sourceIndexes.map((j) => state.correlation[i][j]));
  const covariance = covarianceMatrix(assets, correlation);
  const returns = assets.map((asset) => asset.return);
  const excessReturns = returns.map((value) => value - 0.031);
  const equityPositions = assets.map((asset, index) => (asset.category === "Equity" ? index : -1)).filter((index) => index >= 0);
  const fixedIncomePositions = assets.map((asset, index) => (asset.category === "Fixed Income" ? index : -1)).filter((index) => index >= 0);
  if (!equityPositions.length || !fixedIncomePositions.length) return null;

  const equal = Array(assets.length).fill(0);
  equityPositions.forEach((index) => { equal[index] = target.equityWeight / equityPositions.length; });
  fixedIncomePositions.forEach((index) => { equal[index] = (1 - target.equityWeight) / fixedIncomePositions.length; });
  const starts = [equal];
  equityPositions.forEach((equityIndex) => {
    fixedIncomePositions.forEach((fixedIncomeIndex) => {
      const start = Array(assets.length).fill(0);
      start[equityIndex] = target.equityWeight;
      start[fixedIncomeIndex] = 1 - target.equityWeight;
      starts.push(start);
    });
  });

  const sharpeGradient = (weights) => {
    const covW = matVec(covariance, weights);
    const variance = Math.max(weights.reduce((sum, weight, index) => sum + weight * covW[index], 0), 1e-10);
    const volatility = Math.sqrt(variance);
    const excessReturn = weights.reduce((sum, weight, index) => sum + weight * excessReturns[index], 0);
    return excessReturns.map((value, index) => value / volatility - (excessReturn * covW[index]) / Math.pow(volatility, 3));
  };

  const candidates = starts.map((start) => {
    let weights = projectToFixedMix(start, equityPositions, fixedIncomePositions, target.equityWeight);
    for (let iteration = 0; iteration < 150; iteration += 1) {
      const gradient = sharpeGradient(weights);
      const rate = 0.08 / Math.sqrt(iteration + 1);
      weights = projectToFixedMix(
        weights.map((weight, index) => weight + rate * gradient[index]),
        equityPositions,
        fixedIncomePositions,
        target.equityWeight
      );
    }
    return { weights, stats: portfolioStats(weights, assets, correlation) };
  });

  const best = candidates.reduce((winner, candidate) => {
    if (!winner || candidate.stats.sharpe > winner.stats.sharpe + 1e-10) return candidate;
    if (Math.abs(candidate.stats.sharpe - winner.stats.sharpe) <= 1e-10 && candidate.stats.expectedReturn > winner.stats.expectedReturn) return candidate;
    return winner;
  }, null);
  if (!best) return null;

  const fullWeights = Array(state.assets.length).fill(0);
  best.weights.forEach((weight, index) => {
    fullWeights[sourceIndexes[index]] = weight;
  });
  return {
    ...target,
    fixedIncomeWeight: 1 - target.equityWeight,
    weights: fullWeights,
    categoryWeights: categoryWeightsFromWeights(fullWeights),
    stats: portfolioStats(fullWeights, state.assets, state.correlation),
  };
}

function getFixedPortfolioModel() {
  const sp = benchmarkByName("S&P 500");
  const agg = benchmarkByName("AGG");
  const signature = JSON.stringify({
    assumptions: overallFrontierSignature(),
    benchmarks: [sp, agg].map((benchmark) => benchmark
      ? [benchmark.name, benchmark.return, benchmark.volatility]
      : null),
    sleeveCap: fixedPortfolioSleeveCap,
    targets: fixedPortfolioTargets,
  });
  if (fixedPortfolioCache?.signature === signature) return fixedPortfolioCache.value;
  if (!sp || !agg) return null;
  const frontierSource = getOverallSubAssetFrontier();
  if (!frontierSource?.frontier?.length) return null;
  const rows = fixedPortfolioTargets.map(optimizeFixedMix).filter(Boolean);
  const frontier = frontierSource.frontier;
  const assetPoints = frontierSource.assetPoints;
  const blendPoints = Array.from({ length: 11 }, (_, index) => index / 10).map((spWeight) => ({
    label: spWeight === 0 ? "AGG" : spWeight === 1 ? "S&P 500" : `${Math.round(spWeight * 100)}/${Math.round((1 - spWeight) * 100)}`,
    ...benchmarkBlendStats(spWeight, sp, agg),
  }));
  const value = {
    rows,
    sp,
    agg,
    blendPoints,
    frontier,
    assetPoints,
  };
  fixedPortfolioCache = { signature, value };
  return value;
}

function renderFixedAllocationCards(rows) {
  return rows.map((row) => {
    const items = [
      { label: "Equity", value: row.equityWeight, color: categoryColor("Equity") },
      { label: "Fixed Income", value: row.fixedIncomeWeight, color: categoryColor("Fixed Income") },
    ];
    let angle = -Math.PI / 2;
    const slices = items.map((item) => {
      const nextAngle = angle + item.value * Math.PI * 2;
      const path = pieSliceMarkup({ ...item, displayPct: wholePct(item.value) }, 1, angle, nextAngle);
      angle = nextAngle;
      return path;
    }).join("");
    return `<div class="overall-allocation-card fixed-allocation-card" data-fixed-portfolio="${row.label}" data-equity-weight="${row.equityWeight}" data-fixed-income-weight="${row.fixedIncomeWeight}">
      <h3>${row.label} Portfolio</h3>
      <div class="overall-card-body">
        <svg viewBox="0 0 124 124" role="img" aria-label="${row.label} allocation pie chart">
          ${slices}
          <circle cx="62" cy="62" r="48" fill="none" stroke="${chartTheme.surface}" stroke-width="1.5"></circle>
        </svg>
        <div class="overall-card-legend">
          ${items.map((item) => `<span><i style="--pie-color:${item.color}"></i>${item.label}<strong>${wholePct(item.value)}</strong></span>`).join("")}
        </div>
      </div>
      <div class="overall-benchmark-note">Compound return: ${pct(row.stats.expectedReturn)}<br />Annualized volatility: ${pct(row.stats.volatility)}<br />Sharpe ratio: ${row.stats.sharpe.toFixed(2)}</div>
    </div>`;
  }).join("");
}

function renderFixedFrontierChart(model) {
  const chart = document.querySelector("#fixedFrontierChart");
  if (!chart) return;
  const width = 860;
  const height = 430;
  const pad = { left: 66, right: 36, top: 38, bottom: 62 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;
  const plotted = [
    ...model.frontier.map((point) => ({ x: point.stats.volatility, y: point.stats.expectedReturn })),
    ...model.blendPoints.map((point) => ({ x: point.volatility, y: point.expectedReturn })),
    ...model.assetPoints.map((point) => ({ x: point.stats.volatility, y: point.stats.expectedReturn })),
    ...model.rows.map((row) => ({ x: row.stats.volatility, y: row.stats.expectedReturn })),
  ];
  const minVol = Math.min(...plotted.map((point) => point.x));
  const maxVol = Math.max(...plotted.map((point) => point.x));
  const minReturn = Math.min(...plotted.map((point) => point.y));
  const maxReturn = Math.max(...plotted.map((point) => point.y));
  const xMin = Math.max(0, minVol - (maxVol - minVol) * 0.04);
  const xMax = maxVol + (maxVol - minVol) * 0.05;
  const yMin = Math.max(0, minReturn - (maxReturn - minReturn) * 0.12);
  const yMax = maxReturn + (maxReturn - minReturn) * 0.14;
  const xScale = (value) => pad.left + ((value - xMin) / Math.max(xMax - xMin, 1e-8)) * plotW;
  const yScale = (value) => pad.top + (1 - ((value - yMin) / Math.max(yMax - yMin, 1e-8))) * plotH;
  const xTicks = Array.from({ length: 6 }, (_, i) => xMin + ((xMax - xMin) * i) / 5);
  const yTicks = Array.from({ length: 6 }, (_, i) => yMin + ((yMax - yMin) * i) / 5);
  const pathFor = (points) => points.map((point, index) => `${index ? "L" : "M"} ${xScale(point.stats?.volatility ?? point.volatility).toFixed(1)} ${yScale(point.stats?.expectedReturn ?? point.expectedReturn).toFixed(1)}`).join(" ");
  const frontierPath = pathFor(model.frontier);
  const blendPath = pathFor(model.blendPoints);
  const trianglePoints = (x, y, size = 7) => `${x.toFixed(1)},${(y - size).toFixed(1)} ${(x - size).toFixed(1)},${(y + size).toFixed(1)} ${(x + size).toFixed(1)},${(y + size).toFixed(1)}`;
  const clipId = `fixed-frontier-clip-${Math.abs(seedFromString(overallFrontierSignature(), 1))}`;

  chart.innerHTML = `<div class="frontier-chart-grid">
    <div class="asset-color-legend side-legend">
      <div class="legend-heading">Asset Legend</div>
      ${model.assetPoints.map((point, index) => `<span tabindex="0" role="button" data-frontier-asset="${escapeHtml(point.asset.name)}"><i style="--asset-color:${assetColor(point.asset, state.assets.indexOf(point.asset))}"></i>${point.asset.name}</span>`).join("")}
    </div>
    <svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Efficient frontier with fixed equity and fixed-income portfolios">
      <rect x="0" y="0" width="${width}" height="${height}" fill="${chartTheme.surface}"></rect>
      <defs><clipPath id="${clipId}"><rect x="${pad.left}" y="${pad.top}" width="${plotW}" height="${plotH}"></rect></clipPath></defs>
      <rect x="${pad.left}" y="${pad.top}" width="${plotW}" height="${plotH}" fill="${chartTheme.plot}" stroke="${chartTheme.border}"></rect>
      ${yTicks.map((tick) => `<line x1="${pad.left}" y1="${yScale(tick)}" x2="${width - pad.right}" y2="${yScale(tick)}" stroke="${chartTheme.grid}"></line><text x="${pad.left - 12}" y="${yScale(tick) + 4}" text-anchor="end" class="frontier-axis">${pct(tick)}</text>`).join("")}
      ${xTicks.map((tick) => `<line x1="${xScale(tick)}" y1="${pad.top}" x2="${xScale(tick)}" y2="${height - pad.bottom}" stroke="${chartTheme.gridLight}"></line><text x="${xScale(tick)}" y="${height - 26}" text-anchor="middle" class="frontier-axis">${pct(tick)}</text>`).join("")}
      <g clip-path="url(#${clipId})">
        <path d="${frontierPath}" fill="none" stroke="#3d5568" stroke-width="2.4" stroke-linecap="round"></path>
        <path d="${blendPath}" fill="none" stroke="#b98256" stroke-width="2" stroke-dasharray="5 5" stroke-linecap="round"></path>
        ${model.assetPoints.map((point) => {
          const x = xScale(point.stats.volatility);
          const y = yScale(point.stats.expectedReturn);
          const colorIndex = state.assets.findIndex((asset) => asset.name === point.asset.name);
          return `<g class="asset-point" tabindex="0" role="button" data-asset-name="${escapeHtml(point.asset.name)}" data-tooltip-title="${escapeHtml(point.asset.name)}" data-tooltip-body="Return ${pct(point.stats.expectedReturn)} | Vol ${pct(point.stats.volatility)}">
            <polygon points="${trianglePoints(x, y, 6)}" fill="${assetColor(point.asset, colorIndex)}" stroke="#101820" stroke-width="1.1"></polygon>
          </g>`;
        }).join("")}
        ${model.rows.map((row) => `<g class="selected-point" tabindex="0" role="button" data-tooltip-title="${row.label} Portfolio" data-tooltip-body="Equity ${wholePct(row.equityWeight)} | Fixed Income ${wholePct(row.fixedIncomeWeight)} | Return ${pct(row.stats.expectedReturn)} | Vol ${pct(row.stats.volatility)}">
          <circle cx="${xScale(row.stats.volatility).toFixed(1)}" cy="${yScale(row.stats.expectedReturn).toFixed(1)}" r="6.4" fill="#00a95a" stroke="#101820" stroke-width="1.8"></circle>
        </g>`).join("")}
      </g>
      <g transform="translate(${pad.left + 4}, 16)">
        <line x1="0" y1="0" x2="26" y2="0" stroke="#3d5568" stroke-width="2.4"></line><text x="34" y="4" class="frontier-axis">Efficient Frontier</text>
        <line x1="206" y1="0" x2="232" y2="0" stroke="#b98256" stroke-width="2" stroke-dasharray="5 5"></line><text x="240" y="4" class="frontier-axis">S&amp;P/AGG blend</text>
        <circle cx="398" cy="0" r="6" fill="#00a95a" stroke="#101820" stroke-width="1.5"></circle><text x="412" y="4" class="frontier-axis">Fixed portfolios</text>
        <polygon points="548,-7 541,7 555,7" fill="#3d5568" stroke="#101820" stroke-width="1"></polygon><text x="564" y="4" class="frontier-axis">Sub-assets</text>
      </g>
      <text x="${width / 2}" y="${height - 6}" text-anchor="middle" class="frontier-axis">Annualized volatility</text>
      <text x="16" y="${height / 2}" text-anchor="middle" transform="rotate(-90 16 ${height / 2})" class="frontier-axis">Compound return</text>
    </svg>
  </div>`;
}

function renderFixedPortfolios() {
  const chart = document.querySelector("#fixedFrontierChart");
  const allocationCards = document.querySelector("#fixedAllocationCards");
  const sleeveCards = document.querySelector("#fixedSubSleeveCards");
  if (!chart || !allocationCards || !sleeveCards) return;
  try {
    const model = getFixedPortfolioModel();
    if (!model || model.rows.length !== fixedPortfolioTargets.length) throw new Error("Fixed portfolios could not be calculated from the current assumptions.");
    renderFixedFrontierChart(model);
    allocationCards.innerHTML = renderFixedAllocationCards(model.rows);
    sleeveCards.innerHTML = model.rows.map((row) => renderPieCard(
      `${row.label} Portfolio`,
      state.assets.map((asset, index) => ({
        label: asset.name,
        value: row.weights[index] || 0,
        color: assetColor(asset, index),
      })),
      { variant: "sleeve" }
    )).join("");
  } catch (error) {
    console.error("Fixed portfolio optimization failed:", error);
    chart.innerHTML = `<p class="frontier-note">The fixed portfolios could not run. Check that the selected asset assumptions contain valid returns, volatility, and correlation data.</p>`;
    allocationCards.innerHTML = "";
    sleeveCards.innerHTML = "";
  }
}

function selectedPortfolioAtTargetVolatility(frontier, targetVolatility) {
  const rows = frontier
    .filter((point) => point?.weights && point?.stats)
    .sort((a, b) => a.stats.volatility - b.stats.volatility);
  if (!rows.length) return null;
  if (targetVolatility <= rows[0].stats.volatility) return rows[0];
  if (targetVolatility >= rows.at(-1).stats.volatility) return rows.at(-1);

  for (let i = 0; i < rows.length - 1; i += 1) {
    const left = rows[i];
    const right = rows[i + 1];
    if (targetVolatility < left.stats.volatility || targetVolatility > right.stats.volatility) continue;
    const span = Math.max(right.stats.volatility - left.stats.volatility, 1e-10);
    const mix = Math.max(0, Math.min(1, (targetVolatility - left.stats.volatility) / span));
    const weights = left.weights.map((weight, index) => weight * (1 - mix) + right.weights[index] * mix);
    const total = weights.reduce((sum, weight) => sum + weight, 0) || 1;
    const normalized = weights.map((weight) => weight / total);
    return { weights: normalized, stats: portfolioStats(normalized, state.assets, state.correlation) };
  }

  return rows.reduce((best, point) => (
    Math.abs(point.stats.volatility - targetVolatility) < Math.abs(best.stats.volatility - targetVolatility) ? point : best
  ), rows[0]);
}

function frontierDisplayPointAtVolatility(frontier, targetVolatility) {
  const rows = frontier
    .filter((point) => point?.stats)
    .sort((a, b) => a.stats.volatility - b.stats.volatility);
  if (!rows.length) return null;
  if (targetVolatility <= rows[0].stats.volatility) return { volatility: rows[0].stats.volatility, expectedReturn: rows[0].stats.expectedReturn };
  if (targetVolatility >= rows.at(-1).stats.volatility) return { volatility: rows.at(-1).stats.volatility, expectedReturn: rows.at(-1).stats.expectedReturn };

  for (let i = 0; i < rows.length - 1; i += 1) {
    const left = rows[i].stats;
    const right = rows[i + 1].stats;
    if (targetVolatility < left.volatility || targetVolatility > right.volatility) continue;
    const span = Math.max(right.volatility - left.volatility, 1e-10);
    const mix = Math.max(0, Math.min(1, (targetVolatility - left.volatility) / span));
    return {
      volatility: targetVolatility,
      expectedReturn: left.expectedReturn * (1 - mix) + right.expectedReturn * mix,
    };
  }

  const closest = rows.reduce((best, point) => (
    Math.abs(point.stats.volatility - targetVolatility) < Math.abs(best.stats.volatility - targetVolatility) ? point : best
  ), rows[0]);
  return { volatility: closest.stats.volatility, expectedReturn: closest.stats.expectedReturn };
}

function calculateOverallAllocation() {
  const sp = benchmarkByName("S&P 500");
  const agg = benchmarkByName("AGG");
  if (!sp || !agg) return null;

  const frontierSource = getOverallSubAssetFrontier();
  if (!frontierSource?.frontier?.length) return null;
  const targetMap = [
    { profile: "Conservative", spWeight: 0.40 },
    { profile: "Balanced", spWeight: 0.55 },
    { profile: "Moderate", spWeight: 0.70 },
    { profile: "Growth", spWeight: 0.85 },
    { profile: "Aggressive Growth", spWeight: 1.00 },
  ];
  const blendPoints = [0, 0.4, 0.55, 0.7, 0.85, 1].map((spWeight) => ({
    label: spWeight === 0 ? "AGG" : spWeight === 1 ? "S&P 500" : `${Math.round(spWeight * 100)}/${Math.round((1 - spWeight) * 100)}`,
    ...benchmarkBlendStats(spWeight, sp, agg),
  }));
  const broadCurve = frontierSource.frontier.map((point) => ({
    ...point.stats,
    weights: point.weights,
    stats: point.stats,
  }));
  const peVolatilityMultiplier = overallVolatilityMultipliers[selectedVolatilityCase] || 1;
  const rateVolatilityMultiplier = interestRateMultipliers[selectedInterestRateCase] || 1;
  const volatilityMultiplier = peVolatilityMultiplier * rateVolatilityMultiplier;
  const rows = targetMap.map((target) => {
    const blend = benchmarkBlendStats(target.spWeight, sp, agg);
    const targetVolatility = blend.volatility * volatilityMultiplier;
    const chosen = selectedPortfolioAtTargetVolatility(frontierSource.frontier, targetVolatility);
    const categoryWeights = chosen?.weights ? categoryWeightsFromWeights(chosen.weights) : {};
    const displayPoint = frontierDisplayPointAtVolatility(frontierSource.frontier, targetVolatility);
    return { ...target, targetVolatility, unadjustedTargetVolatility: blend.volatility, volatilityMultiplier, peVolatilityMultiplier, rateVolatilityMultiplier, blend, chosen, displayPoint, categoryWeights };
  });
  return { sp, agg, blendPoints, broadCurve, assetPoints: overallDisplayAssetPoints(), rows };
}

function calculateAdvisorOverallAllocation() {
  const baseModel = calculateOverallAllocation();
  if (!baseModel || !hasConstrainedResults()) return null;

  if (mvoDirty || !frontierResult || frontierResult.error) {
    try {
      frontierResult = calculateEfficientFrontier();
      mvoDirty = false;
    } catch (error) {
      console.error("Advisor overall allocation frontier failed:", error);
    }
  }

  const mvoFrontier = frontierResult && !frontierResult.error ? frontierResult : null;
  const rows = Object.keys(state.profiles).map((profileName) => {
    const result = results[profileName];
    const displayResult = mvoFrontier
      ? selectedMvoDisplayResult(profileName, result, mvoFrontier.frontier)
      : result;
    const profile = state.profiles[profileName];
    const benchmarkRow = baseModel.rows.find((row) => row.profile === profileName);
    return {
      ...benchmarkRow,
      profile: profileName,
      chosen: displayResult,
      displayPoint: displayResult.stats,
      categoryWeights: displayResult.categoryWeights,
      targetVolatility: (profile.targetVolMin + profile.targetVolMax) / 2,
      targetVolMin: profile.targetVolMin,
      targetVolMax: profile.targetVolMax,
      volatilityPercentile: state.volatilityModel?.profiles?.[profileName]?.percentile ?? 0,
    };
  });

  return {
    ...baseModel,
    broadCurve: mvoFrontier
      ? mvoFrontier.frontier.map((point) => ({ ...point.stats, weights: point.weights, stats: point.stats }))
      : baseModel.broadCurve,
    assetPoints: mvoFrontier?.assetPoints || baseModel.assetPoints,
    rows,
  };
}


function getClientOverallBoundedFrontier() {
  const indexes = overallEligibleAssetIndexes();
  const signature = boundedFrontierSignature(indexes);
  if (clientOverallFrontierCache?.signature === signature) return clientOverallFrontierCache.value;
  const frontier = calculateBoundedEfficientFrontier(indexes);
  const value = { ...frontier, assetPoints: overallDisplayAssetPoints() };
  clientOverallFrontierCache = { signature, value };
  return value;
}

function clientAllocationPercentile(profileName) {
  const basePercentile = defaultVolatilityPercentiles[profileName] ?? 50;
  const peShift = (volatilityCases[selectedVolatilityCase] || 0) / 2;
  const rateShift = clientInterestRatePercentileShifts[selectedInterestRateCase] || 0;
  return Math.max(1, Math.min(99, basePercentile + peShift + rateShift));
}

function selectedConstrainedPortfolioAtPercentile(profileName, frontier, percentile) {
  const feasible = feasibleVolatilities(profileName);
  if (!feasible.length) return null;
  ensureVolatilityModel();
  const targetVolatility = percentileValue(feasible, percentile);
  const halfWidth = state.volatilityModel?.profiles?.[profileName]?.halfWidth ?? state.volatilityModel?.halfWidth ?? 0.005;
  const profile = {
    ...sharedConstraintProfile(profileName),
    targetVolMin: Math.max(0, targetVolatility - halfWidth),
    targetVolMax: targetVolatility + halfWidth,
  };
  const rand = seededRandom(seedFromString(constraintSignature(profile), 17));
  let best = null;
  let fallback = null;
  for (let i = 0; i < 900; i += 1) {
    const weights = randomAssetWeights(profile, rand);
    if (!weights) continue;
    const stats = portfolioStats(weights, state.assets, state.correlation);
    const categoryWeights = categoryWeightsFromWeights(weights);
    const inTarget = stats.volatility >= profile.targetVolMin && stats.volatility <= profile.targetVolMax;
    const candidate = { profileName, categoryWeights, weights, stats };
    if (inTarget && (!best || stats.expectedReturn > best.stats.expectedReturn)) best = candidate;
    const gap = stats.volatility < profile.targetVolMin
      ? profile.targetVolMin - stats.volatility
      : stats.volatility > profile.targetVolMax
        ? stats.volatility - profile.targetVolMax
        : 0;
    const fallbackScore = -gap + stats.expectedReturn * 0.001;
    if (!fallback || fallbackScore > fallback.score) fallback = { ...candidate, score: fallbackScore };
  }
  const chosen = best || fallback || selectedPortfolioAtTargetVolatility(frontier, targetVolatility);
  return chosen ? { chosen, targetVolatility } : null;
}

function calculateClientOverallAllocation() {
  const sp = benchmarkByName("S&P 500");
  const agg = benchmarkByName("AGG");
  if (!sp || !agg) return null;

  const displayFrontierSource = getOverallSubAssetFrontier();
  const constrainedFrontierSource = getClientOverallBoundedFrontier();
  if (!displayFrontierSource?.frontier?.length || !constrainedFrontierSource?.frontier?.length) return null;
  const targetMap = [
    { profile: "Conservative", spWeight: 0.40 },
    { profile: "Balanced", spWeight: 0.55 },
    { profile: "Moderate", spWeight: 0.70 },
    { profile: "Growth", spWeight: 0.85 },
    { profile: "Aggressive Growth", spWeight: 1.00 },
  ];
  const blendPoints = [0, 0.4, 0.55, 0.7, 0.85, 1].map((spWeight) => ({
    label: spWeight === 0 ? "AGG" : spWeight === 1 ? "S&P 500" : `${Math.round(spWeight * 100)}/${Math.round((1 - spWeight) * 100)}`,
    ...benchmarkBlendStats(spWeight, sp, agg),
  }));
  const broadCurve = displayFrontierSource.frontier.map((point) => ({
    ...point.stats,
    weights: point.weights,
    stats: point.stats,
  }));
  const peVolatilityMultiplier = overallVolatilityMultipliers[selectedVolatilityCase] || 1;
  const rateVolatilityMultiplier = interestRateMultipliers[selectedInterestRateCase] || 1;
  const volatilityMultiplier = peVolatilityMultiplier * rateVolatilityMultiplier;
  const rows = targetMap.map((target) => {
    const blend = benchmarkBlendStats(target.spWeight, sp, agg);
    const targetVolatility = blend.volatility * volatilityMultiplier;
    const displayChoice = selectedPortfolioAtTargetVolatility(displayFrontierSource.frontier, targetVolatility);
    const allocationPercentile = clientAllocationPercentile(target.profile);
    const allocationChoice = selectedConstrainedPortfolioAtPercentile(target.profile, constrainedFrontierSource.frontier, allocationPercentile);
    const neutralTargetVolatility = blend.volatility;
    const neutralDisplayChoice = selectedPortfolioAtTargetVolatility(displayFrontierSource.frontier, neutralTargetVolatility);
    const categorySourceWeights = displayChoice?.weights || allocationChoice?.chosen?.weights;
    const categoryWeights = categorySourceWeights ? categoryWeightsFromWeights(categorySourceWeights) : {};
    const neutralCategoryWeights = neutralDisplayChoice?.weights ? categoryWeightsFromWeights(neutralDisplayChoice.weights) : null;
    const displayPoint = frontierDisplayPointAtVolatility(displayFrontierSource.frontier, targetVolatility);
    return { ...target, targetVolatility, unadjustedTargetVolatility: blend.volatility, volatilityMultiplier, peVolatilityMultiplier, rateVolatilityMultiplier, blend, chosen: displayChoice || allocationChoice?.chosen, displayPoint, allocationChoice: allocationChoice?.chosen, allocationPercentile, allocationTargetVolatility: allocationChoice?.targetVolatility, categoryWeights, neutralCategoryWeights };
  });
  return { sp, agg, blendPoints, broadCurve, assetPoints: displayFrontierSource.assetPoints, rows };
}
function roundedCategoryMix(categoryWeights) {
  const rawItems = state.categories
    .map((category) => ({ category, value: Math.max(0, categoryWeights?.[category] || 0) }))
    .filter((item) => item.value > 0.00001 || ["Equity", "Fixed Income"].includes(item.category));
  const total = rawItems.reduce((sum, item) => sum + item.value, 0) || 1;
  const scaled = rawItems.map((item) => {
    const exact = item.value / total * 100;
    return { ...item, exact, percent: Math.floor(exact), remainder: exact - Math.floor(exact) };
  });
  let remaining = 100 - scaled.reduce((sum, item) => sum + item.percent, 0);
  [...scaled].sort((a, b) => b.remainder - a.remainder).forEach((item) => {
    if (remaining <= 0) return;
    item.percent += 1;
    remaining -= 1;
  });
  return scaled.filter((item) => item.percent > 0 || ["Equity", "Fixed Income"].includes(item.category));
}

function overallDisplayCategoryWeights(row) {
  const weights = { ...(row.categoryWeights || {}) };
  const cash = Math.max(0, weights.Cash || 0);
  if (cash > 0) {
    if (row.profile === "Aggressive Growth") {
      weights["Fixed Income"] = (weights["Fixed Income"] || 0) + cash;
    } else {
      weights.Equity = (weights.Equity || 0) + cash;
    }
    weights.Cash = 0;
  }
  return weights;
}

function roundedBroadMix(point) {
  const categoryWeights = point?.weights ? categoryWeightsFromWeights(point.weights) : {};
  const mix = roundedCategoryMix(categoryWeights).reduce((out, item) => {
    out[item.category] = item.percent;
    return out;
  }, {});
  return { equityPct: mix.Equity || 0, fixedIncomePct: mix["Fixed Income"] || 0 };
}

function broadBenchmarkLabel(spWeight) {
  if (spWeight >= 0.999) return "100% S&P 500";
  if (spWeight <= 0.001) return "100% AGG";
  return `${Math.round(spWeight * 100)}/${Math.round((1 - spWeight) * 100)} S&P 500/AGG`;
}

function overallCategoryTooltip(categoryWeights) {
  return roundedCategoryMix(categoryWeights)
    .map((item) => `${item.category} ${item.percent}%`)
    .join(" | ");
}

function renderOverallAllocationCards(model) {
  return model.rows.map((row) => {
    const currentMix = roundedCategoryMix(overallDisplayCategoryWeights(row));
    const neutralMix = row.neutralCategoryWeights
      ? roundedCategoryMix(overallDisplayCategoryWeights({ profile: row.profile, categoryWeights: row.neutralCategoryWeights }))
      : null;
    const neutralMap = neutralMix?.reduce((out, item) => {
      out[item.category] = item.percent;
      return out;
    }, {}) || {};
    const items = currentMix.map((item) => {
      const delta = neutralMix ? item.percent - (neutralMap[item.category] || 0) : 0;
      return {
        label: item.category,
        value: item.percent / 100,
        color: categoryColor(item.category),
        displayPct: `${item.percent}%`,
        delta,
      };
    });
    let angle = -Math.PI / 2;
    const total = 1;
    const slices = items.map((item) => {
      const nextAngle = angle + item.value * Math.PI * 2;
      const path = pieSliceMarkup(item, total, angle, nextAngle);
      angle = nextAngle;
      return path;
    }).join("");
    return `<div class="overall-allocation-card">
      <h3>${row.profile}</h3>
      <div class="overall-card-body">
        <svg viewBox="0 0 124 124" role="img" aria-label="${row.profile} broad allocation pie chart">
          ${slices}
          <circle cx="62" cy="62" r="48" fill="none" stroke="${chartTheme.surface}" stroke-width="1.5"></circle>
        </svg>
        <div class="overall-card-legend">
          ${items.map((item) => `<span><i style="--pie-color:${item.color}"></i>${item.label}<strong>${item.displayPct}${item.delta ? `<em class="allocation-delta ${item.delta > 0 ? "positive" : "negative"}">${item.delta > 0 ? "+" : ""}${item.delta}%</em>` : ""}</strong></span>`).join("")}
        </div>
      </div>
      <div class="overall-benchmark-note">Volatility benchmark: ${broadBenchmarkLabel(row.spWeight)} at ${pct(row.unadjustedTargetVolatility)}<br />Adjusted target: ${pct(row.targetVolatility)}</div>
    </div>`;
  }).join("");
}

function renderAdvisorOverallAllocationCards(model) {
  return model.rows.map((row) => {
    const items = state.categories
      .map((category) => ({
        label: category,
        value: Math.max(0, row.categoryWeights?.[category] || 0),
        color: categoryColor(category),
        displayPct: displayAllocationPct(category, row.categoryWeights?.[category] || 0),
      }))
      .filter((item) => item.value > 0.0005);
    const total = items.reduce((sum, item) => sum + item.value, 0) || 1;
    let angle = -Math.PI / 2;
    const slices = items.map((item) => {
      const nextAngle = angle + (item.value / total) * Math.PI * 2;
      const path = pieSliceMarkup(item, total, angle, nextAngle);
      angle = nextAngle;
      return path;
    }).join("");
    return `<div class="overall-allocation-card">
      <h3>${row.profile}</h3>
      <div class="overall-card-body">
        <svg viewBox="0 0 124 124" role="img" aria-label="${row.profile} optimized allocation pie chart">
          ${slices}
          <circle cx="62" cy="62" r="48" fill="none" stroke="${chartTheme.surface}" stroke-width="1.5"></circle>
        </svg>
        <div class="overall-card-legend">
          ${items.map((item) => `<span><i style="--pie-color:${item.color}"></i>${item.label}<strong>${item.displayPct}</strong></span>`).join("")}
        </div>
      </div>
      <div class="overall-benchmark-note">Volatility percentile: ${Number(row.volatilityPercentile).toFixed(0)}th<br />Target volatility: ${pct(row.targetVolMin)} - ${pct(row.targetVolMax)}</div>
    </div>`;
  }).join("");
}

function renderPeValuationChart() {
  const targets = [
    { panel: "#peValuationPanel", chart: "#peValuationChart", toggle: "#togglePeChart" },
    { panel: "#clientPeValuationPanel", chart: "#clientPeValuationChart", toggle: "#clientTogglePeChart" },
  ];
  targets.forEach((target) => {
    const panel = document.querySelector(target.panel);
    const chart = document.querySelector(target.chart);
    const toggle = document.querySelector(target.toggle);
    if (!panel || !chart || !toggle) return;
    panel.classList.toggle("collapsed", !showPeValuationChart);
    toggle.textContent = showPeValuationChart ? "-" : "+";
    toggle.setAttribute("aria-expanded", String(showPeValuationChart));
    toggle.setAttribute("aria-label", showPeValuationChart ? "Hide Market P/E chart" : "Show Market P/E chart");
    chart.innerHTML = showPeValuationChart
      ? `<img class="pe-valuation-image" src="./assets/sp-pe.png?v=20260828-mc-distribution-select-v1" alt="S&P 500 valuation measures showing forward P/E ratio, valuation bands, and latest valuation table" />`
      : "";
  });
}
function renderOverallAllocation() {
  const cards = document.querySelector("#overallAllocationCards");
  const chart = document.querySelector("#overallAllocationChart");
  const peSelect = document.querySelector("#overallVolatilityCaseSelect");
  const rateSelect = document.querySelector("#overallInterestRateSelect");
  if (peSelect) {
    peSelect.innerHTML = Object.keys(volatilityCases).map((name) => `<option value="${name}" ${name === selectedVolatilityCase ? "selected" : ""}>${name}</option>`).join("");
    peSelect.value = selectedVolatilityCase;
  }
  if (rateSelect) {
    rateSelect.innerHTML = Object.keys(interestRateMultipliers).map((name) => `<option value="${name}" ${name === selectedInterestRateCase ? "selected" : ""}>${name}</option>`).join("");
    rateSelect.value = selectedInterestRateCase;
  }
  renderPeValuationChart();
  if (!cards || !chart) return;
  const model = calculateAdvisorOverallAllocation();
  if (!model) {
    cards.innerHTML = "";
    chart.innerHTML = `<p class="frontier-note">Calculating optimized allocations...</p>`;
    return;
  }

  cards.innerHTML = renderAdvisorOverallAllocationCards(model);

  const width = 860;
  const height = 430;
  const pad = { left: 66, right: 36, top: 38, bottom: 62 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;
  const plotted = [
    ...model.broadCurve.map((point) => ({ x: point.volatility, y: point.expectedReturn })),
    ...model.blendPoints.map((point) => ({ x: point.volatility, y: point.expectedReturn })),
    ...(model.assetPoints || []).map((point) => ({ x: point.stats.volatility, y: point.stats.expectedReturn })),
  ];
  const minVol = Math.min(...plotted.map((point) => point.x));
  const maxVol = Math.max(...plotted.map((point) => point.x));
  const minReturn = Math.min(...plotted.map((point) => point.y));
  const maxReturn = Math.max(...plotted.map((point) => point.y));
  const xMin = Math.max(0, minVol - (maxVol - minVol) * 0.04);
  const xMax = maxVol + (maxVol - minVol) * 0.05;
  const yMin = Math.max(0, minReturn - (maxReturn - minReturn) * 0.12);
  const yMax = maxReturn + (maxReturn - minReturn) * 0.14;
  const xScale = (value) => pad.left + ((value - xMin) / Math.max(xMax - xMin, 1e-8)) * plotW;
  const yScale = (value) => pad.top + (1 - ((value - yMin) / Math.max(yMax - yMin, 1e-8))) * plotH;
  const xTicks = Array.from({ length: 6 }, (_, i) => xMin + ((xMax - xMin) * i) / 5);
  const yTicks = Array.from({ length: 6 }, (_, i) => yMin + ((yMax - yMin) * i) / 5);
  const pathFor = (points) => points.map((point, index) => `${index ? "L" : "M"} ${xScale(point.volatility).toFixed(1)} ${yScale(point.expectedReturn).toFixed(1)}`).join(" ");
  const broadPath = pathFor(model.broadCurve);
  const blendPath = pathFor(model.blendPoints);
  const trianglePoints = (x, y, size = 7) => `${x.toFixed(1)},${(y - size).toFixed(1)} ${(x - size).toFixed(1)},${(y + size).toFixed(1)} ${(x + size).toFixed(1)},${(y + size).toFixed(1)}`;
  const clipId = `client-frontier-clip-${Math.abs(seedFromString(`${selectedClientProfile}-${selectedVolatilityCase}-${selectedInterestRateCase}`, 1))}`;
  const tooltipPosition = (x, y, tooltipW = 190, tooltipH = 48) => ({
    x: x + tooltipW + 16 > width - pad.right ? x - tooltipW - 14 : x + 12,
    y: Math.max(pad.top + 8, Math.min(y - 34, height - pad.bottom - tooltipH - 8)),
  });

  chart.innerHTML = `<div class="frontier-chart-grid">
  <div class="asset-color-legend side-legend">
    <div class="legend-heading">Asset Legend</div>
    ${state.assets.map((asset, index) => `<span tabindex="0" role="button" data-frontier-asset="${escapeHtml(asset.name)}"><i style="--asset-color:${assetColor(asset, index)}"></i>${asset.name}</span>`).join("")}
  </div>
  <svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Overall allocation risk return chart">
    <rect x="0" y="0" width="${width}" height="${height}" fill="${chartTheme.surface}"></rect>
    <defs><clipPath id="${clipId}"><rect x="${pad.left}" y="${pad.top}" width="${plotW}" height="${plotH}"></rect></clipPath></defs>
    <rect x="${pad.left}" y="${pad.top}" width="${plotW}" height="${plotH}" fill="${chartTheme.plot}" stroke="${chartTheme.border}"></rect>
    ${yTicks.map((tick) => `<line x1="${pad.left}" y1="${yScale(tick)}" x2="${width - pad.right}" y2="${yScale(tick)}" stroke="${chartTheme.grid}"></line><text x="${pad.left - 12}" y="${yScale(tick) + 4}" text-anchor="end" class="frontier-axis">${pct(tick)}</text>`).join("")}
    ${xTicks.map((tick) => `<line x1="${xScale(tick)}" y1="${pad.top}" x2="${xScale(tick)}" y2="${height - pad.bottom}" stroke="${chartTheme.gridLight}"></line><text x="${xScale(tick)}" y="${height - 26}" text-anchor="middle" class="frontier-axis">${pct(tick)}</text>`).join("")}
    <path d="${broadPath}" fill="none" stroke="#3d5568" stroke-width="2.4" stroke-linecap="round"></path>
    <path d="${blendPath}" fill="none" stroke="#b98256" stroke-width="2" stroke-dasharray="5 5" stroke-linecap="round"></path>
    ${model.blendPoints.map((point) => `<g class="benchmark-point" tabindex="0" role="button" data-tooltip-title="${point.label}" data-tooltip-body="S&amp;P ${pct(point.spWeight)} | AGG ${pct(point.aggWeight)}"><circle cx="${xScale(point.volatility).toFixed(1)}" cy="${yScale(point.expectedReturn).toFixed(1)}" r="4.8" fill="${chartTheme.surface}" stroke="#b98256" stroke-width="2"></circle></g>`).join("")}
    ${(model.assetPoints || []).map((point, index) => {
      const x = xScale(point.stats.volatility);
      const y = yScale(point.stats.expectedReturn);
      const tooltip = tooltipPosition(x, y);
      return `<g class="asset-point" tabindex="0" role="button" data-asset-name="${escapeHtml(point.asset.name)}" data-tooltip-title="${escapeHtml(point.asset.name)}" data-tooltip-body="Return ${pct(point.stats.expectedReturn)} | Vol ${pct(point.stats.volatility)}">
        <polygon points="${trianglePoints(x, y, 6)}" fill="${assetColor(point.asset, index)}" stroke="#101820" stroke-width="1.1"></polygon>
        <g class="asset-tooltip" transform="translate(${tooltip.x.toFixed(1)}, ${tooltip.y.toFixed(1)})">
          <rect x="0" y="0" width="190" height="48" rx="3"></rect>
          <text x="10" y="18">${escapeHtml(point.asset.name)}</text>
          <text x="10" y="36">Return ${pct(point.stats.expectedReturn)} | Vol ${pct(point.stats.volatility)}</text>
        </g>
      </g>`;
    }).join("")}
    <g class="benchmark-point" tabindex="0" role="button" data-tooltip-title="AGG" data-tooltip-body="Return ${pct(model.agg.return)} | Vol ${pct(model.agg.volatility)}"><rect x="${(xScale(model.agg.volatility) - 6).toFixed(1)}" y="${(yScale(model.agg.return) - 6).toFixed(1)}" width="12" height="12" fill="#8a8f98" stroke="#101820" stroke-width="1.2"></rect></g>
    <g class="benchmark-point" tabindex="0" role="button" data-tooltip-title="S&amp;P 500" data-tooltip-body="Return ${pct(model.sp.return)} | Vol ${pct(model.sp.volatility)}"><rect x="${(xScale(model.sp.volatility) - 6).toFixed(1)}" y="${(yScale(model.sp.return) - 6).toFixed(1)}" width="12" height="12" fill="#101820" stroke="#101820" stroke-width="1.2"></rect></g>
    <g transform="translate(${pad.left + 4}, 16)">
      <line x1="0" y1="0" x2="26" y2="0" stroke="#3d5568" stroke-width="2.4"></line><text x="34" y="4" class="frontier-axis">Efficient Frontier</text>
      <line x1="224" y1="0" x2="250" y2="0" stroke="#b98256" stroke-width="2" stroke-dasharray="5 5"></line><text x="258" y="4" class="frontier-axis">S&amp;P/AGG blend</text>
      <polygon points="410,-7 403,7 417,7" fill="#005f73" stroke="#101820" stroke-width="1.1"></polygon><text x="424" y="4" class="frontier-axis">Sub-assets</text>
    </g>
    <text x="${width / 2}" y="${height - 6}" text-anchor="middle" class="frontier-axis">Annualized volatility</text>
    <text x="16" y="${height / 2}" text-anchor="middle" transform="rotate(-90 16 ${height / 2})" class="frontier-axis">Compound return</text>
  </svg></div>`;
}
function normalSample(rand) {
  const u1 = Math.max(rand(), 1e-12);
  const u2 = Math.max(rand(), 1e-12);
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

function benchmarkByName(name) {
  return (state.benchmarks || []).find((benchmark) => benchmark.name === name);
}

function choleskyDecomposition(matrix) {
  const size = matrix.length;
  const lower = Array.from({ length: size }, () => Array(size).fill(0));
  for (let i = 0; i < size; i += 1) {
    for (let j = 0; j <= i; j += 1) {
      let sum = matrix[i][j];
      for (let k = 0; k < j; k += 1) sum -= lower[i][k] * lower[j][k];
      if (i === j) {
        lower[i][j] = Math.sqrt(Math.max(sum, 1e-10));
      } else {
        lower[i][j] = sum / Math.max(lower[j][j], 1e-10);
      }
    }
  }
  return lower;
}

function correlatedNormalVector(cholesky, rand) {
  const independent = cholesky.map(() => normalSample(rand));
  return cholesky.map((row) => row.reduce((sum, value, index) => sum + value * independent[index], 0));
}

function simulateScenarioUniverse(portfolio, seed) {
  const years = 5;
  const months = years * 12;
  const runs = 3000;
  const rand = seededRandom(seed);
  const covariance = covarianceMatrix(state.assets, state.correlation).map((row) => row.map((value) => value / 12));
  const cholesky = choleskyDecomposition(covariance);
  const largeCapIndex = state.assets.findIndex((asset) => asset.name === "U.S. Large Cap");
  const sp = benchmarkByName("S&P 500");
  const agg = benchmarkByName("AGG");
  const monthlyReturns = state.assets.map((asset) => asset.return / 12);
  const aggMonthlyReturn = agg.return / 12;
  const aggMonthlyVolatility = agg.volatility / Math.sqrt(12);
  const paths = [];

  for (let run = 0; run < runs; run += 1) {
    const values = {
      [selectedMcProfile]: [100],
      "S&P 500": [100],
      AGG: [100],
    };
    const assetValues = state.assets.map(() => [100]);
    for (let month = 0; month < months; month += 1) {
      const shocks = correlatedNormalVector(cholesky, rand);
      const assetReturns = state.assets.map((asset, index) => Math.max(-0.95, monthlyReturns[index] + shocks[index]));
      const portfolioReturn = portfolio.weights.reduce((sum, weight, index) => sum + weight * assetReturns[index], 0);
      const spReturn = largeCapIndex >= 0 ? assetReturns[largeCapIndex] : Math.max(-0.95, sp.return / 12 + (sp.volatility / Math.sqrt(12)) * normalSample(rand));
      const aggReturn = Math.max(-0.95, aggMonthlyReturn + aggMonthlyVolatility * normalSample(rand));
      values[selectedMcProfile].push(values[selectedMcProfile].at(-1) * (1 + portfolioReturn));
      values["S&P 500"].push(values["S&P 500"].at(-1) * (1 + spReturn));
      values.AGG.push(values.AGG.at(-1) * (1 + aggReturn));
      assetReturns.forEach((assetReturn, index) => {
        assetValues[index].push(assetValues[index].at(-1) * (1 + assetReturn));
      });
    }
    paths.push({ ...values, assetValues });
  }
  return paths;
}

function currentMonteCarloPortfolio() {
  if (viewMode === "client") {
    const model = calculateClientOverallAllocation();
    const row = model?.rows?.find((item) => item.profile === selectedMcProfile);
    const weights = row?.chosen?.weights || row?.allocationChoice?.weights;
    if (!weights) return null;
    return {
      profileName: selectedMcProfile,
      weights,
      categoryWeights: row.categoryWeights || categoryWeightsFromWeights(weights),
      stats: portfolioStats(weights, state.assets, state.correlation),
    };
  }
  return results[selectedMcProfile] || null;
}
function renderMonteCarloControls() {
  const selects = [
    document.querySelector("#mcProfileSelect"),
    document.querySelector("#mcDistributionProfileSelect"),
  ].filter(Boolean);
  const seedInput = document.querySelector("#mcScenarioSeed");
  if (!selects.length) return;
  const profileNames = Object.keys(state.profiles);
  if (!profileNames.includes(selectedMcProfile)) selectedMcProfile = profileNames.includes(selectedClientProfile) ? selectedClientProfile : profileNames[0];
  selectedClientProfile = selectedMcProfile;
  const options = profileNames.map((name) => `<option value="${name}" ${name === selectedMcProfile ? "selected" : ""}>${name}</option>`).join("");
  selects.forEach((select) => {
    select.innerHTML = options;
    select.value = selectedMcProfile;
  });
  if (seedInput) seedInput.value = monteCarloSeed;
}

function ensureMonteCarloAssetSelection() {
  const names = state.assets.map((asset) => asset.name);
  if (!selectedMcAssets) selectedMcAssets = new Set(names);
  selectedMcAssets = new Set(names.filter((name) => selectedMcAssets.has(name)));
}

function renderMonteCarloAssetToggles() {
  const toggles = document.querySelector("#monteCarloAssetToggles");
  if (!toggles) return;
  ensureMonteCarloAssetSelection();
  toggles.innerHTML = state.assets.map((asset, index) => `
    <label class="asset-toggle" style="--asset-color:${assetColor(asset, index)}">
      <input type="checkbox" data-mc-asset="${escapeHtml(asset.name)}" ${selectedMcAssets.has(asset.name) ? "checked" : ""} />
      <span></span>
      ${escapeHtml(asset.name)}
    </label>
  `).join("");
}

function annualReturnsFromMonthlyValues(values) {
  return [1, 2, 3, 4, 5].map((year) => {
    const endIndex = year * 12;
    const startIndex = endIndex - 12;
    return values[endIndex] / values[startIndex] - 1;
  });
}

function renderMonteCarloAssetsChart(selectedPath) {
  const assetChart = document.querySelector("#monteCarloAssetsChart");
  if (!assetChart || !selectedPath?.assetValues) return;
  renderMonteCarloAssetToggles();

  const rows = state.assets.map((asset, index) => {
    const values = selectedPath.assetValues[index] || [100];
    return {
      asset,
      values,
      totalReturn: (values.at(-1) || 100) / 100 - 1,
      color: assetColor(asset, index),
    };
  }).filter((row) => selectedMcAssets?.has(row.asset.name));
  if (!rows.length) {
    assetChart.innerHTML = `<p class="frontier-note">Select at least one asset to show the scenario path.</p>`;
    return;
  }

  const width = 980;
  const height = 430;
  const pad = { left: 66, right: 88, top: 38, bottom: 52 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;
  const years = [0, 1, 2, 3, 4, 5];
  const returnPaths = rows.map((row) => ({
    ...row,
    returns: row.values.map((value) => value / 100 - 1),
  }));
  const allReturns = returnPaths.flatMap((row) => row.returns);
  const yMinRaw = Math.min(0, ...allReturns);
  const yMaxRaw = Math.max(0, ...allReturns);
  const yPadding = Math.max(0.02, (yMaxRaw - yMinRaw) * 0.12);
  const yMin = Math.floor((yMinRaw - yPadding) * 20) / 20;
  const yMax = Math.ceil((yMaxRaw + yPadding) * 20) / 20;
  const xScale = (month) => pad.left + (month / 60) * plotW;
  const yScale = (value) => pad.top + (1 - ((value - yMin) / Math.max(yMax - yMin, 1e-8))) * plotH;
  const yTicks = Array.from({ length: 5 }, (_, index) => yMin + ((yMax - yMin) * index) / 4);
  const pathFor = (row) => row.returns.map((value, index) => (
    `${index === 0 ? "M" : "L"} ${xScale(index).toFixed(1)},${yScale(value).toFixed(1)}`
  )).join(" ");

  assetChart.innerHTML = `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Monte Carlo sub-sleeve five-year time-weighted return path chart">
    <rect x="0" y="0" width="${width}" height="${height}" fill="${chartTheme.surface}"></rect>
    <rect x="${pad.left}" y="${pad.top}" width="${plotW}" height="${plotH}" fill="${chartTheme.plot}" stroke="${chartTheme.border}"></rect>
    ${yTicks.map((tick) => `<line x1="${pad.left}" y1="${yScale(tick)}" x2="${width - pad.right}" y2="${yScale(tick)}" stroke="${chartTheme.grid}"></line>
      <text x="${width - pad.right + 12}" y="${yScale(tick) + 4}" text-anchor="start" class="frontier-axis">${pct(tick)}</text>`).join("")}
    ${years.map((year) => `<line x1="${xScale(year * 12)}" y1="${pad.top}" x2="${xScale(year * 12)}" y2="${height - pad.bottom}" stroke="${chartTheme.gridLight}"></line>
      <text x="${xScale(year * 12)}" y="${height - 20}" text-anchor="middle" class="frontier-axis">Year ${year}</text>`).join("")}
    <line x1="${pad.left}" y1="${yScale(0)}" x2="${width - pad.right}" y2="${yScale(0)}" stroke="#101820" stroke-width="1.1"></line>
    ${returnPaths.map((row) => `<path d="${pathFor(row)}" fill="none" stroke="${row.color}" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"></path>
      <path d="${pathFor(row)}" fill="none" stroke="transparent" stroke-width="9" data-tooltip-title="${escapeHtml(row.asset.name)}" data-tooltip-body="Five-year return: ${pct(row.totalReturn)}"></path>`).join("")}
    <text x="${pad.left + plotW / 2}" y="${height - 4}" text-anchor="middle" class="frontier-axis">Scenario year</text>
    <text x="16" y="${height / 2}" text-anchor="middle" transform="rotate(-90 16 ${height / 2})" class="frontier-axis">Time-weighted return</text>
  </svg>`;
}

function renderMonteCarloAssetBarsChart(selectedPath) {
  const assetBars = document.querySelector("#monteCarloAssetBarsChart");
  if (!assetBars || !selectedPath?.assetValues) return;
  ensureMonteCarloAssetSelection();

  const rows = state.assets.map((asset, index) => {
    const values = selectedPath.assetValues[index] || [100];
    return {
      asset,
      value: Math.pow((values.at(-1) || 100) / 100, 1 / 5) - 1,
      color: assetColor(asset, index),
    };
  }).filter((row) => selectedMcAssets?.has(row.asset.name));
  if (!rows.length) {
    assetBars.innerHTML = `<p class="frontier-note">Select at least one asset to show the annualized return bars.</p>`;
    return;
  }

  const width = 980;
  const rowH = 25;
  const height = 92 + rows.length * rowH;
  const pad = { left: 226, right: 72, top: 34, bottom: 42 };
  const plotW = width - pad.left - pad.right;
  const values = rows.map((row) => row.value);
  const xMinRaw = Math.min(0, ...values);
  const xMaxRaw = Math.max(0, ...values);
  const xPadding = Math.max(0.02, (xMaxRaw - xMinRaw) * 0.12);
  const xMin = Math.floor((xMinRaw - xPadding) * 20) / 20;
  const xMax = Math.ceil((xMaxRaw + xPadding) * 20) / 20;
  const xScale = (value) => pad.left + ((value - xMin) / Math.max(xMax - xMin, 1e-8)) * plotW;
  const zeroX = xScale(0);
  const ticks = Array.from({ length: 5 }, (_, index) => xMin + ((xMax - xMin) * index) / 4);

  assetBars.innerHTML = `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Monte Carlo sub-sleeve CAGR bar chart">
    <rect x="0" y="0" width="${width}" height="${height}" fill="${chartTheme.surface}"></rect>
    <rect x="${pad.left}" y="${pad.top}" width="${plotW}" height="${height - pad.top - pad.bottom}" fill="${chartTheme.plot}" stroke="${chartTheme.border}"></rect>
    ${ticks.map((tick) => `<line x1="${xScale(tick)}" y1="${pad.top}" x2="${xScale(tick)}" y2="${height - pad.bottom}" stroke="${chartTheme.grid}"></line>
      <text x="${xScale(tick)}" y="${height - 16}" text-anchor="middle" class="frontier-axis">${pct(tick)}</text>`).join("")}
    <line x1="${zeroX}" y1="${pad.top}" x2="${zeroX}" y2="${height - pad.bottom}" stroke="#101820" stroke-width="1.2"></line>
    ${rows.map((row, index) => {
      const y = pad.top + index * rowH + 6;
      const x = Math.min(zeroX, xScale(row.value));
      const w = Math.max(2, Math.abs(xScale(row.value) - zeroX));
      const labelX = row.value >= 0 ? x + w + 8 : x - 8;
      return `<text x="${pad.left - 12}" y="${y + 10}" text-anchor="end" class="frontier-axis">${escapeHtml(row.asset.name)}</text>
        <rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="13" rx="1" fill="${row.color}" data-tooltip-title="${escapeHtml(row.asset.name)}" data-tooltip-body="Five-year CAGR: ${pct(row.value)}"></rect>
        <text x="${labelX.toFixed(1)}" y="${y + 10}" text-anchor="${row.value >= 0 ? "start" : "end"}" class="frontier-axis">${pct(row.value)}</text>`;
    }).join("")}
    <text x="${pad.left + plotW / 2}" y="${height - 2}" text-anchor="middle" class="frontier-axis">Five-year CAGR</text>
  </svg>`;
}


function clientMonteCarloSignature(seed, rows) {
  const assetPart = state.assets.map((asset) => `${asset.return.toFixed(6)},${asset.volatility.toFixed(6)}`).join("|");
  const corrPart = state.correlation.map((row) => row.map((value) => value.toFixed(5)).join(",")).join("|");
  const weightPart = rows.map((row) => `${row.profile}:${row.weights.map((weight) => weight.toFixed(6)).join(",")}`).join("|");
  return `${seed}::${assetPart}::${corrPart}::${weightPart}`;
}

function buildClientMonteCarloFanCache(seed, runs = 100000) {
  const model = calculateClientOverallAllocation();
  const rows = model?.rows?.map((row) => {
    const weights = row.chosen?.weights || row.allocationChoice?.weights;
    return weights ? { profile: row.profile, weights, stats: portfolioStats(weights, state.assets, state.correlation) } : null;
  }).filter(Boolean);
  if (!rows?.length) return null;

  const signature = clientMonteCarloSignature(seed, rows);
  if (clientMonteCarloFanCache?.signature === signature) return clientMonteCarloFanCache;

  const years = 10;
  const displayPathLimit = 800;
  const displayStride = Math.max(1, Math.floor(runs / displayPathLimit));
  const percentiles = [0.50];
  const rand = seededRandom(seed);
  const valuesByProfile = Object.fromEntries(rows.map((row) => [row.profile, Array.from({ length: years + 1 }, () => [])]));
  const endingAnnualizedReturnsByProfile = Object.fromEntries(rows.map((row) => [row.profile, []]));
  const displayPathsByProfile = Object.fromEntries(rows.map((row) => [row.profile, []]));

  for (let run = 0; run < runs; run += 1) {
    const annualPaths = rows.map(() => [0]);
    rows.forEach((row, rowIndex) => {
      let value = 100;
      for (let year = 1; year <= years; year += 1) {
        const annualReturn = Math.max(-0.95, row.stats.expectedReturn + row.stats.volatility * normalSample(rand));
        value *= (1 + annualReturn);
        annualPaths[rowIndex].push((value / 100) - 1);
      }
    });
    rows.forEach((row, rowIndex) => {
      annualPaths[rowIndex].forEach((value, yearIndex) => valuesByProfile[row.profile][yearIndex].push(value));
      const endingTotalReturn = annualPaths[rowIndex][years];
      endingAnnualizedReturnsByProfile[row.profile].push(Math.pow(Math.max(0.0001, 1 + endingTotalReturn), 1 / years) - 1);
      if (run % displayStride === 0 && displayPathsByProfile[row.profile].length < displayPathLimit) {
        displayPathsByProfile[row.profile].push(annualPaths[rowIndex]);
      }
    });
  }

  const summaryPathsByProfile = Object.fromEntries(rows.map((row) => {
    const yearlyStats = valuesByProfile[row.profile].map((yearValues) => {
      const sorted = [...yearValues].sort((a, b) => a - b);
      const median = fractionalPercentileValue(sorted, 0.50);
      const standardDeviation = standardDeviationValue(yearValues);
      return { median, standardDeviation };
    });
    return [row.profile, [
      { key: "minusOneStdDev", label: "-1 Std Dev", values: yearlyStats.map((stat) => Math.max(-0.99, stat.median - stat.standardDeviation)) },
      { key: "median", label: "Median", values: yearlyStats.map((stat) => stat.median) },
      { key: "plusOneStdDev", label: "+1 Std Dev", values: yearlyStats.map((stat) => stat.median + stat.standardDeviation) },
    ]];
  }));

  clientMonteCarloFanCache = { signature, displayPathsByProfile, summaryPathsByProfile, endingAnnualizedReturnsByProfile };
  return clientMonteCarloFanCache;
}
function annualReturnPathFromMonthlyValues(values) {
  return Array.from({ length: 6 }, (_, year) => (values[Math.min(year * 12, values.length - 1)] / 100) - 1);
}

function standardDeviationValue(values) {
  if (!values.length) return 0;
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const variance = values.reduce((sum, value) => sum + Math.pow(value - mean, 2), 0) / values.length;
  return Math.sqrt(Math.max(0, variance));
}
function fractionalPercentileValue(sortedValues, percentile) {
  if (!sortedValues.length) return 0;
  const index = (sortedValues.length - 1) * percentile;
  const lower = Math.floor(index);
  const upper = Math.ceil(index);
  const mix = index - lower;
  return sortedValues[lower] * (1 - mix) + sortedValues[upper] * mix;
}

function renderClientMonteCarloFanChart(chart, portfolio, scenarioSeed) {
  const cache = buildClientMonteCarloFanCache(scenarioSeed, 100000);
  const portfolioPaths = cache?.displayPathsByProfile?.[portfolio.profileName] || [];
  const years = Array.from({ length: 11 }, (_, index) => index);
  const summaryPaths = cache?.summaryPathsByProfile?.[portfolio.profileName] || [];
  const pathValues = [...portfolioPaths.flat(), ...summaryPaths.flatMap((path) => path.values || [])];
  const finitePathValues = pathValues.filter((value) => Number.isFinite(value));
  const visibleMax = Math.max(0.40, ...finitePathValues.map((value) => Math.min(value, 3.0)));
  const visibleMin = Math.min(-0.10, ...finitePathValues.map((value) => Math.max(value, -0.80)));
  const yMin = Math.floor((visibleMin - 0.05) * 4) / 4;
  const yMax = Math.ceil((visibleMax + 0.10) * 4) / 4;
  const width = 980;
  const height = 430;
  const pad = { left: 82, right: 142, top: 58, bottom: 58 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;
  const xScale = (year) => pad.left + (year / 10) * plotW;
  const yScale = (value) => pad.top + (1 - ((value - yMin) / Math.max(yMax - yMin, 1e-8))) * plotH;
  const yTicks = Array.from({ length: 6 }, (_, i) => yMin + ((yMax - yMin) * i) / 5);
  const clampToPlot = (value) => Math.min(yMax, Math.max(yMin, value));
  const fanPath = portfolioPaths.map((path) => path.map((value, index) => `${index ? "L" : "M"} ${xScale(index).toFixed(1)} ${yScale(clampToPlot(value)).toFixed(1)}`).join(" ")).join(" ");
  const clippedLinePath = (values) => values.map((value, index) => `${index ? "L" : "M"} ${xScale(index).toFixed(1)} ${yScale(clampToPlot(value)).toFixed(1)}`).join(" ");
  const minusOne = summaryPaths.find((path) => path.key === "minusOneStdDev");
  const median = summaryPaths.find((path) => path.key === "median");
  const plusOne = summaryPaths.find((path) => path.key === "plusOneStdDev");
  const annualizedEnding = (path) => Math.pow(Math.max(0.0001, 1 + path.values.at(-1)), 1 / 10) - 1;
  const summaryLabel = (path, label, color, dy = 0) => {
    const endValue = path.values.at(-1);
    return `<text x="${(xScale(10) + 10).toFixed(1)}" y="${(yScale(clampToPlot(endValue)) + dy).toFixed(1)}" class="frontier-axis percentile-path-label" fill="${color}">${label}: ${pct(annualizedEnding(path))}</text>`;
  };

  const clipId = `monte-carlo-clip-${Math.abs(seedFromString(`${portfolio.profileName}-${scenarioSeed}`, 1))}`;

  chart.innerHTML = `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Monte Carlo portfolio total return paths with median and standard deviation lines">
    <rect x="0" y="0" width="${width}" height="${height}" fill="${chartTheme.surface}"></rect>
    <defs><clipPath id="${clipId}"><rect x="${pad.left}" y="${pad.top}" width="${plotW}" height="${plotH}"></rect></clipPath></defs>
    <rect x="${pad.left}" y="${pad.top}" width="${plotW}" height="${plotH}" fill="${chartTheme.plot}" stroke="${chartTheme.border}"></rect>
    ${yTicks.map((tick) => `<line x1="${pad.left}" y1="${yScale(tick)}" x2="${width - pad.right}" y2="${yScale(tick)}" stroke="${chartTheme.grid}"></line>
      <text x="${pad.left - 10}" y="${yScale(tick) + 4}" text-anchor="end" class="frontier-axis">${pct(tick)}</text>`).join("")}
    ${years.map((year) => `<line x1="${xScale(year)}" y1="${pad.top}" x2="${xScale(year)}" y2="${height - pad.bottom}" stroke="${chartTheme.gridLight}"></line>
      <text x="${xScale(year)}" y="${height - 24}" text-anchor="middle" class="frontier-axis">Year ${year}</text>`).join("")}
    <line x1="${pad.left}" y1="${yScale(0)}" x2="${width - pad.right}" y2="${yScale(0)}" stroke="#101820" stroke-width="1.1"></line>
    <g clip-path="url(#${clipId})">
      <path d="${fanPath}" fill="none" stroke="#8fc7e8" stroke-width="0.55" stroke-opacity="0.18" stroke-linecap="round" stroke-linejoin="round"></path>
      ${minusOne ? `<path d="${clippedLinePath(minusOne.values)}" fill="none" stroke="#b98256" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"></path>` : ""}
      ${median ? `<path d="${clippedLinePath(median.values)}" fill="none" stroke="#101820" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"></path>` : ""}
      ${plusOne ? `<path d="${clippedLinePath(plusOne.values)}" fill="none" stroke="#3d5568" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"></path>` : ""}
    </g>
    ${plusOne ? summaryLabel(plusOne, "+1 Std Dev", "#3d5568", -5) : ""}
    ${median ? summaryLabel(median, "Median", "#101820", 4) : ""}
    ${minusOne ? summaryLabel(minusOne, "-1 Std Dev", "#b98256", 13) : ""}
    <g transform="translate(${pad.left}, 24)">
      <line x1="0" y1="0" x2="24" y2="0" stroke="#8fc7e8" stroke-width="4" stroke-opacity="0.45"></line><text x="32" y="4" class="frontier-axis">100,000 simulations</text>
      <line x1="210" y1="0" x2="234" y2="0" stroke="#b98256" stroke-width="2.2"></line><text x="242" y="4" class="frontier-axis">-1 Std Dev</text>
      <line x1="374" y1="0" x2="398" y2="0" stroke="#101820" stroke-width="2.8"></line><text x="406" y="4" class="frontier-axis">Median</text>
      <line x1="502" y1="0" x2="526" y2="0" stroke="#3d5568" stroke-width="2.2"></line><text x="534" y="4" class="frontier-axis">+1 Std Dev</text>
    </g>
    <text x="${width / 2}" y="${height - 6}" text-anchor="middle" class="frontier-axis">Scenario year</text>
    <text x="24" y="${height / 2}" text-anchor="middle" transform="rotate(-90 24 ${height / 2})" class="frontier-axis">Total return</text>
  </svg>`;
}
function renderClientMonteCarloDistributionChart(chart, portfolio, scenarioSeed) {
  const cache = buildClientMonteCarloFanCache(scenarioSeed, 100000);
  const values = cache?.endingAnnualizedReturnsByProfile?.[portfolio.profileName] || [];
  if (!values.length) {
    chart.innerHTML = `<p class="frontier-note">Distribution is not available.</p>`;
    return;
  }

  const sorted = [...values].sort((a, b) => a - b);
  const xMin = -0.20;
  const xMax = 0.30;
  const binCount = 28;
  const binWidth = (xMax - xMin) / binCount;
  const bins = Array.from({ length: binCount }, (_, index) => ({
    start: xMin + index * binWidth,
    end: xMin + (index + 1) * binWidth,
    count: 0,
  }));
  values.forEach((value) => {
    const index = Math.max(0, Math.min(binCount - 1, Math.floor((value - xMin) / Math.max(binWidth, 1e-8))));
    bins[index].count += 1;
  });

  const width = 980;
  const height = 340;
  const pad = { left: 66, right: 28, top: 36, bottom: 54 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;
  const yMax = Math.max(...bins.map((bin) => bin.count / values.length), 0.01) * 1.12;
  const xScale = (value) => pad.left + ((value - xMin) / Math.max(xMax - xMin, 1e-8)) * plotW;
  const yScale = (value) => pad.top + (1 - (value / Math.max(yMax, 1e-8))) * plotH;
  const xTicks = Array.from({ length: 6 }, (_, index) => xMin + ((xMax - xMin) * index) / 5);
  const yTicks = Array.from({ length: 5 }, (_, index) => (yMax * index) / 4);
  const median = fractionalPercentileValue(sorted, 0.50);
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;

  chart.innerHTML = `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Monte Carlo ending annualized return distribution">
    <rect x="0" y="0" width="${width}" height="${height}" fill="${chartTheme.surface}"></rect>
    <rect x="${pad.left}" y="${pad.top}" width="${plotW}" height="${plotH}" fill="${chartTheme.plot}" stroke="${chartTheme.border}"></rect>
    ${yTicks.map((tick) => `<line x1="${pad.left}" y1="${yScale(tick)}" x2="${width - pad.right}" y2="${yScale(tick)}" stroke="${chartTheme.grid}"></line>
      <text x="${pad.left - 10}" y="${yScale(tick) + 4}" text-anchor="end" class="frontier-axis">${pct(tick)}</text>`).join("")}
    ${xTicks.map((tick) => `<line x1="${xScale(tick)}" y1="${pad.top}" x2="${xScale(tick)}" y2="${height - pad.bottom}" stroke="${chartTheme.gridLight}"></line>
      <text x="${xScale(tick)}" y="${height - 24}" text-anchor="middle" class="frontier-axis">${pct(tick)}</text>`).join("")}
    ${bins.map((bin) => {
      const x = xScale(bin.start) + 1;
      const barW = Math.max(1, xScale(bin.end) - xScale(bin.start) - 2);
      const barH = Math.max(0, yScale(0) - yScale(bin.count / values.length));
      return `<rect x="${x.toFixed(1)}" y="${yScale(bin.count / values.length).toFixed(1)}" width="${barW.toFixed(1)}" height="${barH.toFixed(1)}" fill="#8fc7e8" opacity="0.78"></rect>`;
    }).join("")}
    <line x1="${xScale(median)}" y1="${pad.top}" x2="${xScale(median)}" y2="${height - pad.bottom}" stroke="#101820" stroke-width="2.2"></line>
    <line x1="${xScale(mean)}" y1="${pad.top}" x2="${xScale(mean)}" y2="${height - pad.bottom}" stroke="#b98256" stroke-width="2" stroke-dasharray="6 5"></line>
    <g transform="translate(${pad.left}, 18)">
      <line x1="0" y1="0" x2="22" y2="0" stroke="#101820" stroke-width="2.2"></line><text x="30" y="4" class="frontier-axis">Median ${pct(median)}</text>
      <line x1="156" y1="0" x2="178" y2="0" stroke="#b98256" stroke-width="2" stroke-dasharray="6 5"></line><text x="186" y="4" class="frontier-axis">Average ${pct(mean)}</text>
    </g>
    <text x="${pad.left + plotW / 2}" y="${height - 4}" text-anchor="middle" class="frontier-axis">Ending annualized return</text>
    <text x="16" y="${height / 2}" text-anchor="middle" transform="rotate(-90 16 ${height / 2})" class="frontier-axis">Share of simulations</text>
  </svg>`;
}
function renderMonteCarlo() {
  renderMonteCarloControls();
  const chart = document.querySelector("#monteCarloChart");
  const assetChart = document.querySelector("#monteCarloAssetsChart");
  const assetBars = document.querySelector("#monteCarloAssetBarsChart");
  const distributionChart = document.querySelector("#monteCarloDistributionChart");
  if (!chart) return;

  const portfolio = currentMonteCarloPortfolio();
  if (!portfolio) return;
  const sp = benchmarkByName("S&P 500");
  const agg = benchmarkByName("AGG");
  if (!sp || !agg) {
    chart.innerHTML = `<p class="frontier-note">Benchmark assumptions are not available.</p>`;
    if (assetChart) assetChart.innerHTML = "";
    if (assetBars) assetBars.innerHTML = "";
    return;
  }

  const scenarioSeed = seedFromString(`${monteCarloSeed}`, 9101);
  if (viewMode === "client") {
    renderClientMonteCarloFanChart(chart, portfolio, scenarioSeed);
    if (distributionChart) renderClientMonteCarloDistributionChart(distributionChart, portfolio, scenarioSeed);
    if (assetChart) assetChart.innerHTML = "";
    if (assetBars) assetBars.innerHTML = "";
    return;
  }
  if (distributionChart) distributionChart.innerHTML = "";
  const paths = simulateScenarioUniverse(portfolio, scenarioSeed);
  const pickRand = seededRandom(scenarioSeed + 99);
  const selectedPath = paths[Math.floor(pickRand() * paths.length)];
  const series = [
    { label: "S&P 500", expectedReturn: sp.return, volatility: sp.volatility, values: selectedPath["S&P 500"] },
    { label: selectedMcProfile, expectedReturn: portfolio.stats.expectedReturn, volatility: portfolio.stats.volatility, values: selectedPath[selectedMcProfile] },
  ];
  const years = [1, 2, 3, 4, 5];
  const annualSeries = series.map((row) => ({
    ...row,
    annualReturns: annualReturnsFromMonthlyValues(row.values),
  }));
  const width = 980;
  const height = 390;
  const pad = { left: 66, right: 28, top: 48, bottom: 54 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;
  const allAnnualReturns = annualSeries.flatMap((row) => row.annualReturns);
  const yMinRaw = Math.min(0, ...allAnnualReturns);
  const yMaxRaw = Math.max(0, ...allAnnualReturns);
  const yPadding = Math.max(0.02, (yMaxRaw - yMinRaw) * 0.12);
  const yMin = Math.floor((yMinRaw - yPadding) * 20) / 20;
  const yMax = Math.ceil((yMaxRaw + yPadding) * 20) / 20;
  const yScale = (value) => pad.top + (1 - ((value - yMin) / Math.max(yMax - yMin, 1e-8))) * plotH;
  const zeroY = yScale(0);
  const groupW = plotW / years.length;
  const barW = Math.min(42, groupW / 5);
  const xCenter = (index) => pad.left + groupW * index + groupW / 2;
  const colors = {
    "S&P 500": "#101820",
    [selectedMcProfile]: "#007d87",
    AGG: "#d6a100",
  };
  const yTicks = Array.from({ length: 5 }, (_, i) => yMin + ((yMax - yMin) * i) / 4);
  const legendStep = 170;
  const legendWidth = legendStep * (annualSeries.length - 1) + 96;
  const legendStart = pad.left + plotW / 2 - legendWidth / 2;

  chart.innerHTML = `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Monte Carlo random annual return scenario chart">
    <rect x="0" y="0" width="${width}" height="${height}" fill="${chartTheme.surface}"></rect>
    <rect x="${pad.left}" y="${pad.top}" width="${plotW}" height="${plotH}" fill="${chartTheme.plot}" stroke="${chartTheme.border}"></rect>
    ${yTicks.map((tick) => `<line x1="${pad.left}" y1="${yScale(tick)}" x2="${width - pad.right}" y2="${yScale(tick)}" stroke="${chartTheme.grid}"></line>
      <text x="${pad.left - 10}" y="${yScale(tick) + 4}" text-anchor="end" class="frontier-axis">${pct(tick)}</text>`).join("")}
    <line x1="${pad.left}" y1="${zeroY}" x2="${width - pad.right}" y2="${zeroY}" stroke="#101820" stroke-width="1.2"></line>
    ${years.map((year, index) => `<text x="${xCenter(index)}" y="${height - 18}" text-anchor="middle" class="frontier-axis">Year ${year}</text>`).join("")}
    ${annualSeries.map((row, seriesIndex) => row.annualReturns.map((value, yearIndex) => {
      const x = xCenter(yearIndex) - ((annualSeries.length - 1) * barW * 1.15) / 2 + seriesIndex * barW * 1.15 - barW / 2;
      const y = Math.min(yScale(value), zeroY);
      const h = Math.max(2, Math.abs(zeroY - yScale(value)));
      const labelY = value >= 0 ? y - 6 : y + h + 14;
      return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" rx="1" fill="${colors[row.label]}" data-tooltip-title="${escapeHtml(row.label)}" data-tooltip-body="Year ${years[yearIndex]}: ${pct(value)}"></rect>
        <text x="${(x + barW / 2).toFixed(1)}" y="${labelY.toFixed(1)}" text-anchor="middle" class="frontier-axis">${pct(value)}</text>`;
    }).join("")).join("")}
    <g transform="translate(${legendStart}, 20)">
      ${annualSeries.map((row, index) => `<rect x="${index * legendStep}" y="-7" width="22" height="4" rx="2" fill="${colors[row.label]}"></rect><text x="${index * legendStep + 30}" y="4" class="frontier-axis">${row.label}</text>`).join("")}
    </g>
    <text x="${pad.left}" y="${pad.top - 14}" class="frontier-axis">Annual Return</text>
  </svg>`;

  renderMonteCarloAssetsChart(selectedPath);
  renderMonteCarloAssetBarsChart(selectedPath);
}

function renderFrontierChart(selected, frontier, assetPoints, profile, options = {}) {
  const box = document.querySelector(options.chartSelector || "#frontierChart");
  if (!box) return;
  const constraintsSelector = options.constraintsSelector === undefined ? "#mvoConstraints" : options.constraintsSelector;
  const region = globalFeasibleRegion(selected, frontier);
  const benchmarkPoints = (state.benchmarks || []).map((benchmark) => ({
    benchmark,
    stats: {
      expectedReturn: benchmark.return,
      volatility: benchmark.volatility,
    },
  }));
  const spBenchmark = benchmarkPoints.find((point) => point.benchmark.name === "S&P 500");
  const aggBenchmark = benchmarkPoints.find((point) => point.benchmark.name === "AGG");
  const benchmarkBlendPoints = spBenchmark && aggBenchmark
    ? [
      { spWeight: 0.10, aggWeight: 0.90, label: "10/90" },
      { spWeight: 0.20, aggWeight: 0.80, label: "20/80" },
      { spWeight: 0.30, aggWeight: 0.70, label: "30/70" },
      { spWeight: 0.40, aggWeight: 0.60, label: "40/60" },
      { spWeight: 0.50, aggWeight: 0.50, label: "50/50" },
      { spWeight: 0.60, aggWeight: 0.40, label: "60/40" },
      { spWeight: 0.70, aggWeight: 0.30, label: "70/30" },
      { spWeight: 0.80, aggWeight: 0.20, label: "80/20" },
      { spWeight: 0.90, aggWeight: 0.10, label: "90/10" },
    ].map((blend) => ({
      ...blend,
      stats: {
        expectedReturn: (spBenchmark.stats.expectedReturn * blend.spWeight) + (aggBenchmark.stats.expectedReturn * blend.aggWeight),
        volatility: (spBenchmark.stats.volatility * blend.spWeight) + (aggBenchmark.stats.volatility * blend.aggWeight),
      },
    }))
    : [];
  const all = [...frontier, ...assetPoints, ...benchmarkPoints, ...benchmarkBlendPoints, selected, ...region.points.map((point) => ({ stats: point.stats })), ...region.hull.map((point) => ({ stats: point.stats }))];
  const regionDotStep = Math.max(1, Math.ceil(region.points.length / 950));
  const visibleRegionPoints = region.points.filter((_, index) => index % regionDotStep === 0);
  const minVol = Math.min(...all.map((p) => p.stats.volatility));
  const maxVol = Math.max(...all.map((p) => p.stats.volatility));
  const minReturn = Math.min(...all.map((p) => p.stats.expectedReturn));
  const maxReturn = Math.max(...all.map((p) => p.stats.expectedReturn));
  const xMin = Math.max(0, minVol - (maxVol - minVol) * 0.025);
  const xMax = maxVol + (maxVol - minVol) * 0.035;
  const yMin = Math.max(0, minReturn - (maxReturn - minReturn) * 0.06);
  const yMax = maxReturn + (maxReturn - minReturn) * 0.055;
  const width = 820;
  const height = 430;
  const pad = { left: 66, right: 32, top: 34, bottom: 64 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;
  const xScale = (value) => pad.left + ((value - xMin) / Math.max(xMax - xMin, 1e-8)) * plotW;
  const yScale = (value) => pad.top + (1 - ((value - yMin) / Math.max(yMax - yMin, 1e-8))) * plotH;
  const smoothPath = (points) => {
    if (points.length < 2) return "";
    const coords = points.map((point) => ({
      x: xScale(point.stats.volatility),
      y: yScale(point.stats.expectedReturn),
    }));
    if (coords.length === 2) return `M ${coords[0].x.toFixed(1)} ${coords[0].y.toFixed(1)} L ${coords[1].x.toFixed(1)} ${coords[1].y.toFixed(1)}`;
    let path = `M ${coords[0].x.toFixed(1)} ${coords[0].y.toFixed(1)}`;
    for (let i = 0; i < coords.length - 1; i += 1) {
      const p0 = coords[Math.max(0, i - 1)];
      const p1 = coords[i];
      const p2 = coords[i + 1];
      const p3 = coords[Math.min(coords.length - 1, i + 2)];
      const cp1 = {
        x: p1.x + (p2.x - p0.x) / 6,
        y: p1.y + (p2.y - p0.y) / 6,
      };
      const cp2 = {
        x: p2.x - (p3.x - p1.x) / 6,
        y: p2.y - (p3.y - p1.y) / 6,
      };
      path += ` C ${cp1.x.toFixed(1)} ${cp1.y.toFixed(1)}, ${cp2.x.toFixed(1)} ${cp2.y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
    }
    return path;
  };
  const frontierPath = smoothPath(frontier);
  const regionPolygon = region.hull.map((point) => `${xScale(point.x).toFixed(1)},${yScale(point.y).toFixed(1)}`).join(" ");
  const xTicks = Array.from({ length: 6 }, (_, i) => xMin + ((xMax - xMin) * i) / 5);
  const yTicks = Array.from({ length: 6 }, (_, i) => yMin + ((yMax - yMin) * i) / 5);
  const clipId = `advisor-frontier-clip-${Math.abs(seedFromString(`${selected.profileName}-${selectedVolatilityCase}-${selectedAllocationPreset}-${selectedSubAllocationPreset}`, 1))}`;
  const bandX = xScale(profile.targetVolMin);
  const bandWidth = Math.max(2, xScale(profile.targetVolMax) - bandX);
  const selectedX = xScale(selected.stats.volatility);
  const selectedY = yScale(selected.stats.expectedReturn);
  const regionShape = region.hull.length >= 3
    ? `<polygon points="${regionPolygon}" fill="#8ecae6" opacity="0.32" stroke="#2f80b7" stroke-width="2" stroke-linejoin="round"></polygon>`
    : region.hull.length === 2
      ? `<line x1="${xScale(region.hull[0].x).toFixed(1)}" y1="${yScale(region.hull[0].y).toFixed(1)}" x2="${xScale(region.hull[1].x).toFixed(1)}" y2="${yScale(region.hull[1].y).toFixed(1)}" stroke="#8ecae6" stroke-width="14" stroke-linecap="round" opacity="0.42"></line>
        <line x1="${xScale(region.hull[0].x).toFixed(1)}" y1="${yScale(region.hull[0].y).toFixed(1)}" x2="${xScale(region.hull[1].x).toFixed(1)}" y2="${yScale(region.hull[1].y).toFixed(1)}" stroke="#2f80b7" stroke-width="2.2" stroke-linecap="round"></line>`
      : "";
  const subRows = state.assets.map((asset, index) => {
    const actual = selected.weights[index] || 0;
    return `<tr>
      <td>${asset.name}</td>
      <td>${asset.category}</td>
      <td>${pct(actual)}</td>
      <td>${pct(asset.minWeight)}</td>
      <td>${pct(asset.maxWeight)}</td>
      <td class="${constraintStatus(actual, asset.minWeight, asset.maxWeight) === "In range" ? "pos" : "warn"}">${constraintStatus(actual, asset.minWeight, asset.maxWeight)}</td>
    </tr>`;
  }).join("");
  const chartLabel = (name) => ({
    "International Developed Equity": "Intl Developed",
    "Emerging Markets Equity": "EM Equity",
    "US Short Treasuries": "Short Treasuries",
    "US Intermediate Treasuries": "Interm Treasuries",
    "US Long Treasuries": "Long Treasuries",
    "Investment Grade Corporate": "IG Corporate",
    "High Yield": "High Yield",
    "International Fixed Income (H)": "Intl Fixed Income (H)",
  }[name] || name);
  const trianglePoints = (x, y, size = 6) => `${x.toFixed(1)},${(y - size).toFixed(1)} ${(x - size).toFixed(1)},${(y + size).toFixed(1)} ${(x + size).toFixed(1)},${(y + size).toFixed(1)}`;
  const benchmarkColor = (name) => ({
    "S&P 500": "#101820",
    "AGG": "#8a8f98",
  }[name] || "#101820");
  const tooltipPosition = (x, y, tooltipW = 190, tooltipH = 48) => ({
    x: x + tooltipW + 16 > width - pad.right ? x - tooltipW - 14 : x + 12,
    y: Math.max(pad.top + 8, Math.min(y - 34, height - pad.bottom - tooltipH - 8)),
  });
  const selectedTooltip = tooltipPosition(selectedX, selectedY, 190, 48);

  box.innerHTML = `<div class="frontier-chart-grid">
  <div class="asset-color-legend side-legend">
    <div class="legend-heading">Asset Legend</div>
    ${state.assets.map((asset, index) => `<span tabindex="0" role="button" data-frontier-asset="${escapeHtml(asset.name)}"><i style="--asset-color:${assetColor(asset, index)}"></i>${asset.name}</span>`).join("")}
  </div>
  <svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Efficient frontier chart showing MVO portfolio volatility and expected return">
    <rect x="0" y="0" width="${width}" height="${height}" fill="${chartTheme.surface}"></rect>
    <defs><clipPath id="${clipId}"><rect x="${pad.left}" y="${pad.top}" width="${plotW}" height="${plotH}"></rect></clipPath></defs>
    <rect x="${pad.left}" y="${pad.top}" width="${plotW}" height="${plotH}" fill="${chartTheme.plot}" stroke="${chartTheme.border}"></rect>
    ${yTicks.map((tick) => `<line x1="${pad.left}" y1="${yScale(tick)}" x2="${width - pad.right}" y2="${yScale(tick)}" stroke="${chartTheme.grid}"></line>
      <text x="${pad.left - 12}" y="${yScale(tick) + 4}" text-anchor="end" class="frontier-axis">${pct(tick)}</text>`).join("")}
    ${xTicks.map((tick) => `<line x1="${xScale(tick)}" y1="${pad.top}" x2="${xScale(tick)}" y2="${height - pad.bottom}" stroke="${chartTheme.gridLight}"></line>
      <text x="${xScale(tick)}" y="${height - 26}" text-anchor="middle" class="frontier-axis">${pct(tick)}</text>`).join("")}
    <g clip-path="url(#${clipId})">
      ${regionShape}
      ${visibleRegionPoints.map((point) => `<circle cx="${xScale(point.x).toFixed(1)}" cy="${yScale(point.y).toFixed(1)}" r="1.45" fill="#2f80b7" opacity="0.18"></circle>`).join("")}
    </g>
    <rect x="${bandX.toFixed(1)}" y="${pad.top}" width="${bandWidth.toFixed(1)}" height="${plotH}" fill="#00a95a" opacity="0.11"></rect>
    <line x1="${bandX.toFixed(1)}" y1="${pad.top}" x2="${bandX.toFixed(1)}" y2="${height - pad.bottom}" stroke="#00a95a" stroke-width="1.4" stroke-dasharray="5 5"></line>
    <line x1="${(bandX + bandWidth).toFixed(1)}" y1="${pad.top}" x2="${(bandX + bandWidth).toFixed(1)}" y2="${height - pad.bottom}" stroke="#00a95a" stroke-width="1.4" stroke-dasharray="5 5"></line>
    ${spBenchmark && aggBenchmark ? `<line x1="${xScale(aggBenchmark.stats.volatility).toFixed(1)}" y1="${yScale(aggBenchmark.stats.expectedReturn).toFixed(1)}" x2="${xScale(spBenchmark.stats.volatility).toFixed(1)}" y2="${yScale(spBenchmark.stats.expectedReturn).toFixed(1)}" stroke="#536575" stroke-width="1.6" stroke-dasharray="5 4" opacity="0.9"></line>` : ""}
    ${benchmarkBlendPoints.map((blend) => {
      const x = xScale(blend.stats.volatility);
      const y = yScale(blend.stats.expectedReturn);
      return `<g class="benchmark-point blend-point" tabindex="0" role="button" aria-label="${blend.label} S&P 500 and AGG blend" data-tooltip-title="${blend.label} S&amp;P/AGG" data-tooltip-body="S&amp;P ${pct(blend.spWeight)} | AGG ${pct(blend.aggWeight)}">
        <circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="4.6" fill="${chartTheme.surface}" stroke="#536575" stroke-width="2"></circle>
      </g>`;
    }).join("")}
    ${assetPoints.map((p, index) => {
      const x = xScale(p.stats.volatility);
      const y = yScale(p.stats.expectedReturn);
      const tooltipW = 190;
      const tooltipH = 48;
      const tooltip = tooltipPosition(x, y, tooltipW, tooltipH);
      return `<g class="asset-point" tabindex="0" role="button" aria-label="${p.asset.name}: return ${pct(p.stats.expectedReturn)}, volatility ${pct(p.stats.volatility)}" data-asset-name="${escapeHtml(p.asset.name)}" data-tooltip-title="${escapeHtml(p.asset.name)}" data-tooltip-body="Return ${pct(p.stats.expectedReturn)} | Vol ${pct(p.stats.volatility)}">
        <polygon points="${trianglePoints(x, y, 6)}" fill="${assetColor(p.asset, index)}" stroke="#101820" stroke-width="1.1"></polygon>
        <g class="asset-tooltip" transform="translate(${tooltip.x.toFixed(1)}, ${tooltip.y.toFixed(1)})">
          <rect x="0" y="0" width="${tooltipW}" height="${tooltipH}" rx="3"></rect>
          <text x="10" y="18">${p.asset.name}</text>
          <text x="10" y="36">Return ${pct(p.stats.expectedReturn)} | Vol ${pct(p.stats.volatility)}</text>
        </g>
      </g>`;
    }).join("")}
    ${benchmarkPoints.map((p) => {
      const x = xScale(p.stats.volatility);
      const y = yScale(p.stats.expectedReturn);
      const tooltipW = 190;
      const tooltipH = 48;
      const tooltip = tooltipPosition(x, y, tooltipW, tooltipH);
      return `<g class="benchmark-point" tabindex="0" role="button" aria-label="${p.benchmark.name} benchmark" data-tooltip-title="${escapeHtml(p.benchmark.name)}" data-tooltip-body="Reference benchmark">
        <rect x="${(x - 6).toFixed(1)}" y="${(y - 6).toFixed(1)}" width="12" height="12" fill="${benchmarkColor(p.benchmark.name)}" stroke="#101820" stroke-width="1.2"></rect>
        <g class="asset-tooltip" transform="translate(${tooltip.x.toFixed(1)}, ${tooltip.y.toFixed(1)})">
          <rect x="0" y="0" width="${tooltipW}" height="${tooltipH}" rx="3"></rect>
          <text x="10" y="18">${p.benchmark.name}</text>
          <text x="10" y="36">Reference benchmark</text>
        </g>
      </g>`;
    }).join("")}
    <path d="${frontierPath}" fill="none" stroke="#101820" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"></path>
    <g class="selected-point" tabindex="0" role="button" aria-label="${selected.profileName}: return ${pct(selected.stats.expectedReturn)}, volatility ${pct(selected.stats.volatility)}" data-tooltip-title="${escapeHtml(selected.profileName)}" data-tooltip-body="Return ${pct(selected.stats.expectedReturn)} | Vol ${pct(selected.stats.volatility)}">
      <circle cx="${selectedX.toFixed(1)}" cy="${selectedY.toFixed(1)}" r="8" fill="#00a95a" stroke="#101820" stroke-width="2"></circle>
      <g class="asset-tooltip" transform="translate(${selectedTooltip.x.toFixed(1)}, ${selectedTooltip.y.toFixed(1)})">
        <rect x="0" y="0" width="190" height="48" rx="3"></rect>
        <text x="10" y="18">${selected.profileName}</text>
        <text x="10" y="36">Return ${pct(selected.stats.expectedReturn)} | Vol ${pct(selected.stats.volatility)}</text>
      </g>
    </g>
    <g transform="translate(${pad.left + 8}, 14)">
      <circle cx="0" cy="0" r="6" fill="#00a95a" stroke="#101820" stroke-width="1.5"></circle><text x="14" y="4" class="frontier-axis">Selected portfolio</text>
      <rect x="168" y="-7" width="16" height="14" fill="#8ecae6" opacity="0.45" stroke="#2f80b7"></rect><text x="192" y="4" class="frontier-axis">Allowable region</text>
      <rect x="350" y="-7" width="16" height="14" fill="#00a95a" opacity="0.11" stroke="#00a95a"></rect>
      <line x1="350" y1="-8" x2="350" y2="8" stroke="#00a95a" stroke-width="1.4" stroke-dasharray="4 3"></line>
      <line x1="366" y1="-8" x2="366" y2="8" stroke="#00a95a" stroke-width="1.4" stroke-dasharray="4 3"></line>
      <text x="374" y="4" class="frontier-axis">Target Volatility</text>
      <rect x="550" y="-6" width="12" height="12" fill="#101820" stroke="#101820" stroke-width="1.2"></rect><text x="568" y="4" class="frontier-axis">S&amp;P 500</text>
      <rect x="635" y="-6" width="12" height="12" fill="#8a8f98" stroke="#101820" stroke-width="1.2"></rect><text x="653" y="4" class="frontier-axis">AGG</text>
    </g>
    <text x="${width / 2}" y="${height - 6}" text-anchor="middle" class="frontier-axis">Annualized volatility</text>
    <text x="16" y="${height / 2}" text-anchor="middle" transform="rotate(-90 16 ${height / 2})" class="frontier-axis">Compound return</text>
  </svg>
  </div>
  `;

  const constraintsBox = constraintsSelector ? document.querySelector(constraintsSelector) : null;
  if (constraintsBox) {
    constraintsBox.innerHTML = `<div class="chart-constraints">
    <div class="constraint-grid">
      <div>
        <div class="constraint-title">Allocation Constraints</div>
        <table class="constraint-table">
          <thead><tr><th>Asset</th><th>Category</th><th>Actual</th><th>Min</th><th>Max</th><th>Status</th></tr></thead>
          <tbody>${subRows}</tbody>
        </table>
      </div>
    </div>
  </div>`;
  }
}

function renderAll() {
  renderMetrics();
  renderSummary();
  renderProfiles();
  renderAssets();
  renderOverallAllocation();
  renderAllocationWeights();
  renderWeights();
  renderFundModels();
  renderMvo();
  if (fixedIsActive()) renderFixedPortfolios();
  if (monteCarloIsActive()) renderMonteCarlo();
}

function hasConstrainedResults() {
  return Object.keys(state?.profiles || {}).every((name) => results[name]);
}

function ensureConstrainedResults() {
  if (!hasConstrainedResults()) runOptimization();
}
function activateTab(tabName) {
  document.querySelectorAll(".tab").forEach((x) => x.classList.remove("active"));
  document.querySelectorAll(".page").forEach((x) => x.classList.remove("active"));
  const tab = Array.from(document.querySelectorAll(`.tab[data-tab="${tabName}"]`))
    .find((candidate) => candidate.dataset.viewTab === viewMode || candidate.dataset.viewTab === "all");
  const page = document.querySelector(`#${tabName}`);
  if (tab) tab.classList.add("active");
  if (page) page.classList.add("active");
  if (tabName === "overallAllocation" || tabName === "mvo") ensureConstrainedResults();
  if (tabName === "mvo") refreshMvo();
  if (tabName === "fixed") renderFixedPortfolios();
  if (tabName === "overallAllocation") renderOverallAllocation();
}

function setViewMode(mode) {
  viewMode = mode === "client" ? "client" : "advisor";
  document.body.dataset.viewMode = viewMode;
  const select = document.querySelector("#viewModeSelect");
  if (select) select.value = viewMode;
  activateTab("assets");
}

function renderEditableInputs() {
  renderProfiles();
  renderAssets();
  renderOverallAllocation();
}

function setPath(path, value) {
  const parts = path.split(".");
  let target = state;
  for (let i = 0; i < parts.length - 1; i += 1) target = target[parts[i]];
  target[parts.at(-1)] = value;
}

function resetModel() {
  state = clone(baseData);
  selectedAssumptionYear = baseData.defaultAssumptionYear || "2027";
  applyAssumptionYear(selectedAssumptionYear);
  selectedVolatilityCase = "Neutral";
  selectedInterestRateCase = "Neutral";
  selectedClientProfile = "Moderate";
  selectedMcProfile = "Moderate";
  monteCarloSeed = 75;
  selectedMcAssets = null;
  selectedAllocationPreset = "Unconstrained";
  selectedSubAllocationPreset = "Special";
  advisorVolatilityPercentiles = { ...defaultVolatilityPercentiles };
  applyAllocationPreset(selectedAllocationPreset);
  applySubAllocationPreset(selectedSubAllocationPreset);
  ensureVolatilityModel();
  applyVolatilityCase(selectedVolatilityCase);
  renderEditableInputs();
  runOptimization();
}

function applyAllocationPreset(name) {
  selectedAllocationPreset = name;
  Object.entries(state.profiles).forEach(([profileName, profile]) => {
    state.categories.forEach((category) => {
      if (name === "Unconstrained") {
        profile.categoryBounds[category] = { min: 0, max: 1 };
      } else {
        profile.categoryBounds[category] = clone(baseData.profiles[profileName].categoryBounds[category]);
      }
    });
  });
}

function applySubAllocationPreset(name) {
  selectedSubAllocationPreset = name;
  state.assets.forEach((asset, index) => {
    if (name === "Unconstrained") {
      asset.minWeight = 0;
      asset.maxWeight = 1;
    } else if (name === "Special") {
      const bounds = specialSubAllocationBounds[asset.name];
      if (!bounds) {
        throw new Error(`Special allocation constraints are missing for ${asset.name}.`);
      }
      asset.minWeight = bounds.min;
      asset.maxWeight = bounds.max;
    } else {
      asset.minWeight = baseData.assets[index].minWeight;
      asset.maxWeight = baseData.assets[index].maxWeight;
    }
  });
}

function refreshMvo() {
  if (!mvoDirty && frontierResult) {
    renderMvo();
    return;
  }
  renderMvoSelectedStatus(selectedMvoProfile, null, "Checking ranges...");
  const advisorFrontier = document.querySelector("#frontierChart");
  const advisorWeights = document.querySelector("#mvoWeightCharts");
  const advisorConstraints = document.querySelector("#mvoConstraints");
  if (advisorFrontier) advisorFrontier.innerHTML = `<p class="frontier-note">Calculating efficient frontier...</p>`;
  if (advisorWeights) advisorWeights.innerHTML = `<p class="frontier-note">Calculating weights...</p>`;
  if (advisorConstraints) advisorConstraints.innerHTML = "";
  setTimeout(() => {
    try {
      frontierResult = calculateEfficientFrontier();
      mvoDirty = false;
      renderMvo();
    } catch (error) {
      console.error("Advisor portfolio optimization failed:", error);
      frontierResult = { error: error.message };
      mvoDirty = false;
      renderMvo();
    }
  }, 25);
}

function updateAdvisorVolatilityPercentile(input) {
  const profileName = input.dataset.advisorVolatilityPercentile;
  if (!profileName || input.value.trim() === "") return;
  const displayedPercentile = Math.max(0, Math.min(100, num(input.value)));
  const caseShift = volatilityCases[selectedVolatilityCase] || 0;
  advisorVolatilityPercentiles[profileName] = displayedPercentile - caseShift;
  ensureVolatilityModel();
  state.volatilityModel.profiles[profileName].percentile = displayedPercentile;
  state.volatilityModel.profiles[profileName].halfWidth = state.volatilityModel.halfWidth;
  results = {};
  runOptimization();
}

function shiftAdvisorVolatilityPercentiles(delta) {
  ensureVolatilityModel();
  const caseShift = volatilityCases[selectedVolatilityCase] || 0;
  Object.keys(state.profiles).forEach((profileName) => {
    const profileModel = state.volatilityModel.profiles[profileName];
    const current = Number(profileModel.percentile ?? advisorVolatilityPercentiles[profileName] ?? 50);
    const next = Math.max(0, Math.min(100, current + delta));
    advisorVolatilityPercentiles[profileName] = next - caseShift;
    profileModel.percentile = next;
    profileModel.halfWidth = state.volatilityModel.halfWidth;
  });
  results = {};
  runOptimization();
}

function scheduleAdvisorPercentileUpdate(input) {
  window.clearTimeout(advisorPercentileTimer);
  advisorPercentileTimer = window.setTimeout(() => {
    if (!input.isConnected || input.value.trim() === "") return;
    updateAdvisorVolatilityPercentile(input);
  }, 350);
}

function mvoIsActive() {
  return document.querySelector("#mvo")?.classList.contains("active");
}

function clientPortfolioIsActive() {
  return document.querySelector("#clientPortfolio")?.classList.contains("active");
}

function fixedIsActive() {
  return document.querySelector("#fixed")?.classList.contains("active");
}

function monteCarloIsActive() {
  return document.querySelector("#monteCarlo")?.classList.contains("active");
}

function scheduleMvoRefresh(force = false) {
  mvoDirty = true;
  if (!force && !mvoIsActive()) return;
  window.clearTimeout(mvoTimer);
  mvoTimer = window.setTimeout(runOptimization, 90);
}

function refreshLiveOutputs() {
  applyVolatilityModel();
  results = calculateConstrainedResults();
  mvoDirty = true;
  renderAllocationWeights();
  renderWeights();
  renderOverallAllocation();
  renderFundModels();
  if (fixedIsActive()) renderFixedPortfolios();
  if (mvoIsActive()) refreshMvo();
}

function scheduleLiveUpdate() {
  window.clearTimeout(liveUpdateTimer);
  liveUpdateTimer = window.setTimeout(refreshLiveOutputs, 180);
}

function exportPdfReport() {
  if (!state) return;
  prePdfAssumptionSet = selectedAssumptionSet;
  applyAssumptionSet("CORE");
  renderAssets();
  renderAllocationWeights();
  renderWeights();
  renderFundModels();
  mvoDirty = true;
  if (mvoDirty || !frontierResult) {
    try {
      frontierResult = calculateEfficientFrontier();
      mvoDirty = false;
    } catch (error) {
      frontierResult = { error: error.message };
      mvoDirty = false;
    }
  }
  renderMvo();
  renderFundModelPrintContent();
  document.body.classList.add("pdf-export");
  window.setTimeout(() => window.print(), 150);
}

function updateInputState(input) {
  const value = input.dataset.type === "percent" ? num(input.value) / 100 : num(input.value);
  setPath(input.dataset.path, value);
  applyVolatilityModel();
  mvoDirty = true;
}

function commitInputUpdate(input) {
  updateInputState(input);
  runOptimization();
}

function showHoverTooltip(target, event = null) {
  const title = target.dataset.tooltipTitle;
  const body = target.dataset.tooltipBody;
  if (!title) return;
  let tooltip = document.querySelector("#hoverTooltip");
  if (!tooltip) {
    tooltip = document.createElement("div");
    tooltip.id = "hoverTooltip";
    tooltip.className = "hover-tooltip";
    document.body.appendChild(tooltip);
  }
  tooltip.replaceChildren();
  const titleNode = document.createElement("strong");
  titleNode.textContent = title;
  tooltip.appendChild(titleNode);
  if (body) {
    const bodyNode = document.createElement("span");
    bodyNode.textContent = body;
    tooltip.appendChild(bodyNode);
  }
  tooltip.classList.add("visible");
  moveHoverTooltip(event, target);
}

function moveHoverTooltip(event, fallbackTarget = null) {
  const tooltip = document.querySelector("#hoverTooltip");
  if (!tooltip?.classList.contains("visible")) return;
  const rect = tooltip.getBoundingClientRect();
  const sourceRect = fallbackTarget?.getBoundingClientRect?.();
  const sourceX = event?.clientX ?? (sourceRect ? sourceRect.left + sourceRect.width / 2 : 24);
  const sourceY = event?.clientY ?? (sourceRect ? sourceRect.top + sourceRect.height / 2 : 24);
  let left = sourceX + 14;
  let top = sourceY + 14;
  if (left + rect.width > window.innerWidth - 10) left = sourceX - rect.width - 14;
  if (top + rect.height > window.innerHeight - 10) top = sourceY - rect.height - 14;
  tooltip.style.left = `${Math.max(10, left)}px`;
  tooltip.style.top = `${Math.max(10, top)}px`;
}

function hideHoverTooltip() {
  document.querySelector("#hoverTooltip")?.classList.remove("visible");
}

function focusFrontierAssetFromLegend(legendItem) {
  const assetName = legendItem?.dataset?.frontierAsset;
  if (!assetName) return false;
  const chart = legendItem.closest(".frontier-chart-grid");
  const point = Array.from(chart?.querySelectorAll(".asset-point[data-asset-name]") || [])
    .find((item) => item.dataset.assetName === assetName);
  if (!point) return false;
  hideHoverTooltip();
  point.focus();
  return true;
}

document.addEventListener("mouseover", (event) => {
  const target = event.target.closest("[data-tooltip-title]");
  if (target) showHoverTooltip(target, event);
});

document.addEventListener("mousemove", (event) => {
  if (event.target.closest("[data-tooltip-title]")) moveHoverTooltip(event);
});

document.addEventListener("mouseout", (event) => {
  const target = event.target.closest("[data-tooltip-title]");
  if (target && !target.contains(event.relatedTarget)) hideHoverTooltip();
});

document.addEventListener("focusin", (event) => {
  const target = event.target.closest("[data-tooltip-title]");
  if (target) showHoverTooltip(target);
});

document.addEventListener("focusout", (event) => {
  if (event.target.closest("[data-tooltip-title]")) hideHoverTooltip();
});

document.addEventListener("keydown", (event) => {
  const legendItem = event.target.closest("[data-frontier-asset]");
  if (!legendItem || (event.key !== "Enter" && event.key !== " ")) return;
  event.preventDefault();
  focusFrontierAssetFromLegend(legendItem);
});

document.addEventListener("input", (event) => {
  if (event.target.matches("#mcScenarioSeed")) {
    if (event.target.value.trim() === "") return;
    monteCarloSeed = Math.max(1, Math.round(num(event.target.value) || 1));
    renderMonteCarlo();
    return;
  }
  if (event.target.matches("input[data-advisor-volatility-percentile]")) {
    if (event.target.value.trim() === "") return;
    scheduleAdvisorPercentileUpdate(event.target);
    return;
  }
  if (!event.target.matches("input[data-path]")) return;
  updateInputState(event.target);
  scheduleLiveUpdate();
});

document.addEventListener("change", (event) => {
  if (event.target.matches("#assumptionYearSelect")) {
    if (applyAssumptionYear(event.target.value)) runOptimization();
    return;
  }
  if (event.target.matches("#assumptionSetSelect")) {
    applyAssumptionSet(event.target.value);
    runOptimization();
    return;
  }
  if (event.target.matches("#viewModeSelect")) {
    setViewMode(event.target.value);
    document.querySelector(".view-mode-control")?.classList.remove("open");
    return;
  }
  if (event.target.matches("#mvoProfileSelect")) {
    selectedMvoProfile = event.target.value;
    renderMvo();
    return;
  }
  if (event.target.matches("#clientProfileSelect")) {
    selectedClientProfile = event.target.value;
    selectedMcProfile = selectedClientProfile;
    renderClientPortfolio();
    renderMonteCarloControls();
    return;
  }
  if (event.target.matches("#mcProfileSelect, #mcDistributionProfileSelect")) {
    selectedMcProfile = event.target.value;
    selectedClientProfile = selectedMcProfile;
    renderMonteCarlo();
    renderClientPortfolioControls();
    return;
  }
  if (event.target.matches("input[data-mc-asset]")) {
    ensureMonteCarloAssetSelection();
    const assetName = event.target.dataset.mcAsset;
    if (event.target.checked) selectedMcAssets.add(assetName);
    else selectedMcAssets.delete(assetName);
    renderMonteCarlo();
    return;
  }
  if (event.target.matches("#mcScenarioSeed")) {
    if (event.target.value.trim() === "") return;
    monteCarloSeed = Math.max(1, Math.round(num(event.target.value) || 1));
    event.target.value = monteCarloSeed;
    renderMonteCarlo();
    return;
  }
  if (event.target.matches("#allocationPresetSelect")) {
    applyAllocationPreset(event.target.value);
    runOptimization();
    return;
  }
  if (event.target.matches("#subAllocationPresetSelect")) {
    applySubAllocationPreset(event.target.value);
    runOptimization();
    return;
  }
  if (event.target.matches("input[data-advisor-volatility-percentile]")) {
    window.clearTimeout(advisorPercentileTimer);
    updateAdvisorVolatilityPercentile(event.target);
    return;
  }
  if (event.target.matches("#volatilityCaseSelect")) {
    applyVolatilityCase(event.target.value);
    results = {};
    renderProfiles();
    runOptimization();
    return;
  }
  if (event.target.matches("#overallVolatilityCaseSelect")) {
    applyVolatilityCase(event.target.value);
    results = {};
    renderProfiles();
    runOptimization();
    return;
  }
  if (event.target.matches("#clientOverallVolatilityCaseSelect")) {
    applyVolatilityCase(event.target.value);
    results = {};
    renderProfiles();
    renderOverallAllocation();
    renderClientPortfolio();
    if (viewMode === "client" && monteCarloIsActive()) renderMonteCarlo();
    return;
  }
  if (event.target.matches("#overallInterestRateSelect") || event.target.matches("#clientOverallInterestRateSelect")) {
    selectedInterestRateCase = interestRateMultipliers[event.target.value] === undefined ? "Neutral" : event.target.value;
    renderOverallAllocation();
    renderClientPortfolio();
    if (viewMode === "client" && monteCarloIsActive()) renderMonteCarlo();
    return;
  }
  if (!event.target.matches("input[data-path]")) return;
  commitInputUpdate(event.target);
});

document.addEventListener("click", (event) => {
  const percentileShiftButton = event.target.closest("[data-advisor-percentile-shift]");
  if (percentileShiftButton) {
    shiftAdvisorVolatilityPercentiles(Number(percentileShiftButton.dataset.advisorPercentileShift) || 0);
    return;
  }

  if (event.target.closest("#toggleProviderLogos") || event.target.closest("#clientToggleProviderLogos")) {
    showProviderLogoPanel = !showProviderLogoPanel;
    renderOverallAllocation();
    renderClientPortfolio();
    return;
  }
  if (event.target.closest("#togglePeChart") || event.target.closest("#clientTogglePeChart")) {
    showPeValuationChart = !showPeValuationChart;
    renderPeValuationChart();
    return;
  }

  const legendItem = event.target.closest("[data-frontier-asset]");
  if (legendItem) {
    focusFrontierAssetFromLegend(legendItem);
    return;
  }

  const settingsButton = event.target.closest(".settings-button");
  if (settingsButton) {
    settingsButton.closest(".view-mode-control")?.classList.toggle("open");
    return;
  }
  if (!event.target.closest(".view-mode-control")) {
    document.querySelector(".view-mode-control")?.classList.remove("open");
  }

  const tab = event.target.closest(".tab");
  if (tab) {
    document.querySelectorAll(".tab").forEach((x) => x.classList.remove("active"));
    document.querySelectorAll(".page").forEach((x) => x.classList.remove("active"));
    tab.classList.add("active");
    document.querySelector(`#${tab.dataset.tab}`).classList.add("active");
    if (tab.dataset.tab === "overallAllocation" || tab.dataset.tab === "mvo") ensureConstrainedResults();
    if (tab.dataset.tab === "mvo") refreshMvo();
    if (tab.dataset.tab === "fixed") renderFixedPortfolios();
    if (tab.dataset.tab === "overallAllocation") renderOverallAllocation();
  }

  const dashboardTab = event.target.closest(".dashboard-tab");
  if (dashboardTab) {
    document.querySelectorAll(".dashboard-tab").forEach((x) => x.classList.remove("active"));
    document.querySelectorAll(".dashboard-panel").forEach((x) => x.classList.remove("active"));
    dashboardTab.classList.add("active");
    document.querySelector(`#${dashboardTab.dataset.dashboardTab}`).classList.add("active");
  }

  if (event.target.closest("#selectAllMcAssets")) {
    selectedMcAssets = new Set(state.assets.map((asset) => asset.name));
    renderMonteCarlo();
  }

  if (event.target.closest("#deselectAllMcAssets")) {
    selectedMcAssets = new Set(["U.S. Large Cap"]);
    renderMonteCarlo();
  }

  const fundTab = event.target.closest(".fund-tab");
  if (fundTab) {
    selectedFundProvider = fundTab.dataset.fundProvider;
    renderFundModels();
  }

  const button = event.target.closest("button");
  if (button?.id === "resetModel") resetModel();
  if (button?.id === "exportPdf") exportPdfReport();
});

window.addEventListener("afterprint", () => {
  document.body.classList.remove("pdf-export");
  if (prePdfAssumptionSet && prePdfAssumptionSet !== selectedAssumptionSet) {
    applyAssumptionSet(prePdfAssumptionSet);
    runOptimization();
  }
  prePdfAssumptionSet = null;
});

async function init() {
  try {
    baseData = await fetch("./data/model-data.json?v=20260828-mc-distribution-select-v1", { cache: "no-store" }).then((r) => {
      if (!r.ok) throw new Error(`Could not load model-data.json (${r.status})`);
      return r.json();
    });
    state = clone(baseData);
    selectedAssumptionYear = baseData.defaultAssumptionYear || "2027";
    applyAssumptionYear(selectedAssumptionYear);
    applyAllocationPreset(selectedAllocationPreset);
    applySubAllocationPreset(selectedSubAllocationPreset);
    ensureVolatilityModel();
    applyVolatilityCase(selectedVolatilityCase);
    setViewMode(viewMode);
    runOptimization();
  } catch (error) {
    const message = `Model data did not load: ${error.message}`;
    renderMvoSelectedStatus(selectedMvoProfile, null, "Out of range");
    document.querySelector("#frontierChart").innerHTML = `<p class="frontier-note">${message}</p>`;
  }
}

init();
