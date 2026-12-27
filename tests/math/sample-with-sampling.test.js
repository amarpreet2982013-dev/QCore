"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { StateVectorSimulator } = require("../../StateVectorSimulator");

// ---------------------------------------------------------------------------
// Reference linear-scan implementation (the original sampleWith semantics).
// Used as an oracle to confirm the binary-search replacement selects the
// identical outcome for every draw of the same RNG sequence.
// ---------------------------------------------------------------------------
function referenceSampleWith(probabilities, shots, random) {
    const rows = Object.entries(probabilities);
    const counts = {};
    if (rows.length === 0 || shots <= 0)
        return counts;
    const totalProb = rows.reduce((acc, [, p]) => acc + p, 0);
    const cdf = [];
    let cumulative = 0;
    for (let i = 0; i < rows.length; i++) {
        cumulative += rows[i][1] / totalProb;
        cdf.push([rows[i][0], i === rows.length - 1 ? 1.0 : cumulative]);
    }
    for (let shot = 0; shot < shots; shot++) {
        const r = random();
        for (const [state, threshold] of cdf) {
            if (r <= threshold) {
                counts[state] = (counts[state] ?? 0) + 1;
                break;
            }
        }
    }
    return counts;
}

// Controlled RNG that returns values from a provided array, in order.
function fixedRng(values) {
    let i = 0;
    return () => {
        const v = values[i];
        i += 1;
        return v;
    };
}

// ---------------------------------------------------------------------------
// Degenerate / boundary inputs
// ---------------------------------------------------------------------------
test("sampleWith: empty probabilities returns empty counts", () => {
    const sim = new StateVectorSimulator();
    assert.deepEqual(sim.sampleWith({}, 1000, Math.random), {});
});

test("sampleWith: zero shots returns empty counts", () => {
    const sim = new StateVectorSimulator();
    assert.deepEqual(sim.sampleWith({ "0": 0.5, "1": 0.5 }, 0, Math.random), {});
});

test("sampleWith: negative shots returns empty counts", () => {
    const sim = new StateVectorSimulator();
    assert.deepEqual(sim.sampleWith({ "0": 0.5, "1": 0.5 }, -5, Math.random), {});
});

test("sampleWith: single outcome always selected", () => {
    const sim = new StateVectorSimulator();
    assert.deepEqual(sim.sampleWith({ "0": 1.0 }, 500, Math.random), { "0": 500 });
});

test("sampleWith: zero-probability outcome is never sampled", () => {
    const sim = new StateVectorSimulator();
    const counts = sim.sampleWith({ "0": 1.0, "1": 0.0 }, 1000, sim.samplingRng);
    assert.equal((counts["1"] ?? 0), 0);
    assert.equal(counts["0"], 1000);
});

// ---------------------------------------------------------------------------
// Fixed-RNG boundary values vs manual expectation
// thresholds: ["00" -> 0.5, "01" -> 0.8, "10" -> 1.0]
// ---------------------------------------------------------------------------
test("sampleWith: boundary random values select the correct outcome", () => {
    const sim = new StateVectorSimulator();
    const probabilities = { "00": 0.5, "01": 0.3, "10": 0.2 };
    const values = [
        0,          // 00  (0 <= 0.5)
        0.1,        // 00
        0.5,        // 00  (0.5 <= 0.5, first match)
        0.5000001,  // 01
        0.8,        // 01  (0.8 <= 0.8, first match)
        0.8000001,  // 10
        0.9999999,  // 10
        0.3,        // 00
        0.6,        // 01
        0.7999999,  // 01
    ];
    // thresholds: ["00" -> 0.5, "01" -> 0.8, "10" -> 1.0]
    // 0,0.1,0.5 -> "00"; 0.5000001,0.8 -> "01"; 0.8000001,0.9999999 -> "10";
    // 0.3 -> "00"; 0.6,0.7999999 -> "01"
    const counts = sim.sampleWith(probabilities, values.length, fixedRng(values));
    assert.deepEqual(counts, { "00": 4, "01": 4, "10": 2 });
});

test("sampleWith: random value 0 selects the first outcome", () => {
    const sim = new StateVectorSimulator();
    const counts = sim.sampleWith({ "0": 0.2, "1": 0.8 }, 1, () => 0);
    assert.deepEqual(counts, { "0": 1 });
});

test("sampleWith: random value just below 1 selects the last outcome", () => {
    const sim = new StateVectorSimulator();
    const counts = sim.sampleWith({ "0": 0.2, "1": 0.8 }, 1, () => 0.999999999);
    assert.deepEqual(counts, { "1": 1 });
});

// ---------------------------------------------------------------------------
// Binary search == reference linear scan over a real RNG sequence
// ---------------------------------------------------------------------------
test("sampleWith: identical to reference linear scan for a fixed seed", () => {
    const probabilities = { "00": 0.25, "01": 0.25, "10": 0.25, "11": 0.25 };
    const shots = 5000;
    const simA = new StateVectorSimulator({ seed: 1234 });
    const simB = new StateVectorSimulator({ seed: 1234 });
    const countsA = simA.sampleWith(probabilities, shots, simA.samplingRng);
    const countsB = referenceSampleWith(probabilities, shots, simB.samplingRng);
    assert.deepEqual(countsA, countsB);
});

test("sampleWith: identical to reference linear scan for a skewed distribution", () => {
    const probabilities = { "0": 0.01, "1": 0.02, "2": 0.97 };
    const shots = 10000;
    const simA = new StateVectorSimulator({ seed: 99 });
    const simB = new StateVectorSimulator({ seed: 99 });
    const countsA = simA.sampleWith(probabilities, shots, simA.samplingRng);
    const countsB = referenceSampleWith(probabilities, shots, simB.samplingRng);
    assert.deepEqual(countsA, countsB);
});

// ---------------------------------------------------------------------------
// Deterministic seed reproducibility
// ---------------------------------------------------------------------------
test("sampleWith: same seed reproduces identical counts", () => {
    const probabilities = { "00": 0.5, "11": 0.5 };
    const shots = 2000;
    const run = (seed) => {
        const sim = new StateVectorSimulator({ seed });
        return sim.sampleWith(probabilities, shots, sim.samplingRng);
    };
    assert.deepEqual(run(42), run(42));
});

test("sampleWith: different seeds produce different counts (with high probability)", () => {
    const probabilities = { "0": 0.5, "1": 0.5 };
    const shots = 5000;
    const run = (seed) => {
        const sim = new StateVectorSimulator({ seed });
        return sim.sampleWith(probabilities, shots, sim.samplingRng);
    };
    const a = run(1);
    const b = run(2);
    let differs = false;
    for (const k of Object.keys(a)) {
        if (a[k] !== b[k]) { differs = true; break; }
    }
    assert.ok(differs, "different seeds should produce different counts");
});

// ---------------------------------------------------------------------------
// RNG consumed exactly once per shot, in shot order
// ---------------------------------------------------------------------------
test("sampleWith: RNG consumed exactly once per shot in order", () => {
    const sim = new StateVectorSimulator();
    const draws = [];
    const rng = () => { draws.push(draws.length); return 0.5; };
    sim.sampleWith({ "0": 0.5, "1": 0.5 }, 7, rng);
    assert.deepEqual(draws, [0, 1, 2, 3, 4, 5, 6]);
});

// ---------------------------------------------------------------------------
// Sparse and dense distributions conserve total shots
// ---------------------------------------------------------------------------
test("sampleWith: sparse distribution conserves shot total", () => {
    const sim = new StateVectorSimulator();
    const probabilities = { "000000": 0.5, "111111": 0.5 };
    const shots = 8192;
    const counts = sim.sampleWith(probabilities, shots, sim.samplingRng);
    let total = 0;
    for (const v of Object.values(counts)) total += v;
    assert.equal(total, shots);
    assert.ok(counts["000000"] > 1000 && counts["000000"] < 7192);
    assert.ok(counts["111111"] > 1000 && counts["111111"] < 7192);
});

test("sampleWith: dense distribution conserves shot total", () => {
    const sim = new StateVectorSimulator();
    const n = 64;
    const probabilities = {};
    for (let i = 0; i < n; i++) {
        probabilities[i.toString(2).padStart(6, "0")] = 1 / n;
    }
    const shots = 20000;
    const counts = sim.sampleWith(probabilities, shots, sim.samplingRng);
    let total = 0;
    for (const v of Object.values(counts)) total += v;
    assert.equal(total, shots);
    for (const state of Object.keys(probabilities)) {
        const c = counts[state] ?? 0;
        assert.ok(c > 0 && c < shots / 2, `state ${state} count ${c} out of range`);
    }
});
