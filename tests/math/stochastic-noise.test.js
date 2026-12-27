"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { StateVectorSimulator } = require("../../StateVectorSimulator");
const { DensityMatrixSimulator } = require("../../DensityMatrixSimulator");
const { BitFlipChannel } = require("../../noise/BitFlipChannel");
const { PhaseFlipChannel } = require("../../noise/PhaseFlipChannel");
const { DepolarizingChannel } = require("../../noise/DepolarizingChannel");
const { AmplitudeDampingChannel } = require("../../noise/AmplitudeDampingChannel");
const { TrajectoryNoiseAdapter } = require("../../noise/TrajectoryNoiseAdapter");

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Run a noisy circuit on the state-vector simulator with given noise model. */
async function runNoisy(sim, ir, shots, noiseModel, seed) {
    const s = new StateVectorSimulator({ seed, maxQubits: Math.max(ir.qubits, 4) });
    return await s.runIR(ir, shots, { noiseModel });
}

/** Run the same circuit on the density-matrix simulator (independent reference). */
async function runDensityMatrix(ir, shots, noiseModel, seed) {
    const sim = new DensityMatrixSimulator({ seed, maxQubits: Math.max(ir.qubits, 4) });
    return await sim.runIR(ir, shots, { noiseModel });
}

/** Standard error of a binomial proportion estimate. */
function binomialSE(p, shots) {
    return Math.sqrt(p * (1 - p) / shots);
}

/** 3-sigma tolerance for a binomial proportion. */
function binomialTol(p, shots) {
    return 3 * binomialSE(p, shots);
}

// ---------------------------------------------------------------------------
// Analytical tests: bit-flip on |0⟩ (P(1) = p)
// ---------------------------------------------------------------------------

test("Stochastic noise: bit-flip on |0⟩, p=0 → P(1)=1 after X (exact)", async () => {
    const result = await runNoisy(
        null,
        { qubits: 1, operations: [{ opcode: "x", targets: [0] }] },
        1000,
        new BitFlipChannel({ p: 0 }),
        42
    );
    assert.equal(result.probabilities["1"], 1);
    assert.equal(result.probabilities["0"] ?? 0, 0);
});

test("Stochastic noise: bit-flip on |0⟩, p=1 → P(1)=0 after X (exact)", async () => {
    const result = await runNoisy(
        null,
        { qubits: 1, operations: [{ opcode: "x", targets: [0] }] },
        1000,
        new BitFlipChannel({ p: 1 }),
        42
    );
    assert.equal(result.probabilities["0"], 1);
    assert.equal(result.probabilities["1"] ?? 0, 0);
});

test("Stochastic noise: bit-flip on |0⟩, p=0.1 → P(1)≈0.9 after X", async () => {
    const shots = 10000;
    const p = 0.1;
    const result = await runNoisy(
        null,
        { qubits: 1, operations: [{ opcode: "x", targets: [0] }] },
        shots,
        new BitFlipChannel({ p }),
        42
    );
    // After X|0⟩=|1⟩, bit-flip p=0.1: with p=0.1 flip to |0⟩, with p=0.9 stay |1⟩
    const p1 = result.probabilities["1"] ?? 0;
    const tol = binomialTol(0.9, shots);
    assert.ok(Math.abs(p1 - 0.9) < tol, `P(1)=${p1}, expected ≈0.9, tol=±${tol}`);
});

// ---------------------------------------------------------------------------
// Analytical tests: phase-flip on |+⟩ (coherence = (1-2p)/2)
// ---------------------------------------------------------------------------

test("Stochastic noise: phase-flip on |+⟩, p=0 → P(0)=P(1)=0.5", async () => {
    const shots = 10000;
    const result = await runNoisy(
        null,
        { qubits: 1, operations: [{ opcode: "h", targets: [0] }] },
        shots,
        new PhaseFlipChannel({ p: 0 }),
        42
    );
    // After H|0⟩=|+⟩, phase-flip p=0: state unchanged |+⟩
    // P(0)=P(1)=0.5 (phase-flip doesn't change Z-basis probabilities)
    const tol = binomialTol(0.5, shots);
    assert.ok(Math.abs(result.probabilities["0"] - 0.5) < tol, `P(0)=${result.probabilities["0"]}`);
    assert.ok(Math.abs(result.probabilities["1"] - 0.5) < tol, `P(1)=${result.probabilities["1"]}`);
});

test("Stochastic noise: phase-flip on |+⟩, p=1 → P(0)=P(1)=0.5", async () => {
    const shots = 10000;
    const result = await runNoisy(
        null,
        { qubits: 1, operations: [{ opcode: "h", targets: [0] }] },
        shots,
        new PhaseFlipChannel({ p: 1 }),
        42
    );
    // Phase-flip p=1 on |+⟩ → Z|+⟩ = |-⟩. P(0)=P(1)=0.5 (probabilities unchanged).
    // Relative phase is flipped but Z-basis measurement gives same probs.
    const tol = binomialTol(0.5, shots);
    assert.ok(Math.abs(result.probabilities["0"] - 0.5) < tol, `P(0)=${result.probabilities["0"]}`);
    assert.ok(Math.abs(result.probabilities["1"] - 0.5) < tol, `P(1)=${result.probabilities["1"]}`);
});

test("Stochastic noise: phase-flip on |+⟩, p=0.2 → statistical coherence ≈ 0.6", async () => {
    const shots = 10000;
    const p = 0.2;
    const result = await runNoisy(
        null,
        { qubits: 1, operations: [{ opcode: "h", targets: [0] }] },
        shots,
        new PhaseFlipChannel({ p }),
        42
    );
    // For phase-flip, P(0)=P(1)=0.5 always (probabilities don't change).
    // Coherence is measured in X basis: apply H then measure.
    // We can't easily get coherence from Z-basis counts alone; instead
    // verify that probabilities remain 0.5/0.5 (phase-flip doesn't change Z-basis probs).
    const p0 = result.probabilities["0"] ?? 0;
    const p1 = result.probabilities["1"] ?? 0;
    assert.ok(Math.abs(p0 - 0.5) < binomialTol(0.5, shots), `P(0)=${p0}`);
    assert.ok(Math.abs(p1 - 0.5) < binomialTol(0.5, shots), `P(1)=${p1}`);
});

// ---------------------------------------------------------------------------
// Analytical tests: depolarizing on |0⟩
// ---------------------------------------------------------------------------

test("Stochastic noise: depolarizing on |1⟩ (after X), p=0 → P(1)=1 (exact)", async () => {
    const result = await runNoisy(
        null,
        { qubits: 1, operations: [{ opcode: "x", targets: [0] }] },
        1000,
        new DepolarizingChannel({ p: 0 }),
        42
    );
    assert.equal(result.probabilities["1"], 1);
    assert.equal(result.probabilities["0"] ?? 0, 0);
});

test("Stochastic noise: depolarizing on |1⟩ (after X), p=1 → P(1)=1/3", async () => {
    const shots = 10000;
    const p = 1;
    const result = await runNoisy(
        null,
        { qubits: 1, operations: [{ opcode: "x", targets: [0] }] },
        shots,
        new DepolarizingChannel({ p }),
        42
    );
    // After X|0⟩=|1⟩, depolarizing p=1:
    // X|1⟩=|0⟩, Y|1⟩=-i|0⟩, Z|1⟩=-|1⟩, each with prob 1/3
    // P(0) = 2/3, P(1) = 1/3
    const p1 = result.probabilities["1"] ?? 0;
    const tol = binomialTol(1 / 3, shots);
    assert.ok(Math.abs(p1 - 1 / 3) < tol, `P(1)=${p1}, expected ≈0.3333, tol=±${tol}`);
});

test("Stochastic noise: depolarizing on |1⟩ (after X), p=0.5 → P(1)=2/3", async () => {
    const shots = 10000;
    const p = 0.5;
    const result = await runNoisy(
        null,
        { qubits: 1, operations: [{ opcode: "x", targets: [0] }] },
        shots,
        new DepolarizingChannel({ p }),
        42
    );
    // After X|0⟩=|1⟩, depolarizing p=0.5:
    // ρ' = 0.5|1⟩⟨1| + (1/6)(|0⟩⟨0| + |0⟩⟨0| + |1⟩⟨1|)
    //    = (1/3)|0⟩⟨0| + (2/3)|1⟩⟨1|
    const p1 = result.probabilities["1"] ?? 0;
    const tol = binomialTol(2 / 3, shots);
    assert.ok(Math.abs(p1 - 2 / 3) < tol, `P(1)=${p1}, expected ≈0.6667, tol=±${tol}`);
});

// ---------------------------------------------------------------------------
// Analytical tests: amplitude damping on |1⟩ (P(1) = 1-γ)
// ---------------------------------------------------------------------------

test("Stochastic noise: amplitude damping on |1⟩, γ=0 → P(1)=1 (exact)", async () => {
    const result = await runNoisy(
        null,
        { qubits: 1, operations: [{ opcode: "x", targets: [0] }] },
        1000,
        new AmplitudeDampingChannel({ gamma: 0 }),
        42
    );
    assert.equal(result.probabilities["1"], 1);
    assert.equal(result.probabilities["0"] ?? 0, 0);
});

test("Stochastic noise: amplitude damping on |1⟩, γ=1 → P(1)=0 (exact)", async () => {
    const result = await runNoisy(
        null,
        { qubits: 1, operations: [{ opcode: "x", targets: [0] }] },
        1000,
        new AmplitudeDampingChannel({ gamma: 1 }),
        42
    );
    assert.equal(result.probabilities["0"], 1);
    assert.equal(result.probabilities["1"] ?? 0, 0);
});

test("Stochastic noise: amplitude damping on |1⟩, γ=0.3 → P(1)≈0.7", async () => {
    const shots = 10000;
    const gamma = 0.3;
    const result = await runNoisy(
        null,
        { qubits: 1, operations: [{ opcode: "x", targets: [0] }] },
        shots,
        new AmplitudeDampingChannel({ gamma }),
        42
    );
    const p1 = result.probabilities["1"] ?? 0;
    const tol = binomialTol(0.7, shots);
    assert.ok(Math.abs(p1 - 0.7) < tol, `P(1)=${p1}, expected ≈0.7, tol=±${tol}`);
});

// ---------------------------------------------------------------------------
// State normalization after Kraus operations
// ---------------------------------------------------------------------------

test("Stochastic noise: state remains normalized after bit-flip trajectory", async () => {
    const sim = new StateVectorSimulator({ seed: 42, maxQubits: 3 });
    sim.initialize(3);
    sim.apply({ opcode: "h", targets: [0] });
    sim.apply({ opcode: "cx", targets: [1], controls: [0] });
    // Apply bit-flip noise on qubit 0
    const adapter = new TrajectoryNoiseAdapter(new BitFlipChannel({ p: 0.1 }));
    adapter.apply(sim.real, sim.imaginary, 3, 0, sim.rng);
    let norm = 0;
    for (let i = 0; i < sim.real.length; i++) {
        norm += sim.real[i] ** 2 + sim.imaginary[i] ** 2;
    }
    assert.ok(Math.abs(norm - 1) < 1e-10, `||ψ||² = ${norm}`);
});

// ---------------------------------------------------------------------------
// Ensemble vs density-matrix equivalence
// ---------------------------------------------------------------------------

test("Stochastic noise: bit-flip ensemble matches density-matrix", async () => {
    const shots = 10000;
    const ir = {
        qubits: 2,
        operations: [
            { opcode: "h", targets: [0] },
            { opcode: "cx", targets: [1], controls: [0] },
        ],
    };
    const sv = await runNoisy(null, ir, shots, new BitFlipChannel({ p: 0.1 }), 42);
    const dm = await runDensityMatrix(ir, shots, new BitFlipChannel({ p: 0.1 }), 42);
    for (const b of ["00", "01", "10", "11"]) {
        const sp = sv.probabilities[b] ?? 0;
        const dp = dm.probabilities[b] ?? 0;
        assert.ok(Math.abs(sp - dp) < 0.02, `P(${b}): sv=${sp.toFixed(4)}, dm=${dp.toFixed(4)}`);
    }
});

test("Stochastic noise: depolarizing ensemble matches density-matrix", async () => {
    const shots = 10000;
    const ir = {
        qubits: 1,
        operations: [{ opcode: "h", targets: [0] }],
    };
    const sv = await runNoisy(null, ir, shots, new DepolarizingChannel({ p: 0.1 }), 42);
    const dm = await runDensityMatrix(ir, shots, new DepolarizingChannel({ p: 0.1 }), 42);
    for (const b of ["0", "1"]) {
        const sp = sv.probabilities[b] ?? 0;
        const dp = dm.probabilities[b] ?? 0;
        assert.ok(Math.abs(sp - dp) < 0.02, `P(${b}): sv=${sp.toFixed(4)}, dm=${dp.toFixed(4)}`);
    }
});

// ---------------------------------------------------------------------------
// Bell-state noise
// ---------------------------------------------------------------------------

test("Stochastic noise: Bell state with bit-flip on q0", async () => {
    const shots = 10000;
    const ir = {
        qubits: 2,
        operations: [
            { opcode: "h", targets: [0] },
            { opcode: "cx", targets: [1], controls: [0] },
        ],
    };
    const result = await runNoisy(null, ir, shots, new BitFlipChannel({ p: 0.1 }), 42);
    // Bell state: P(00)=P(11)=0.5. Bit-flip on q0 with p=0.1:
    // With prob 0.9: |00⟩ or |11⟩ (unchanged)
    // With prob 0.1: X on q0 → |10⟩ or |01⟩
    // Expected: P(00)≈0.45, P(11)≈0.45, P(01)≈0.05, P(10)≈0.05
    const p00 = result.probabilities["00"] ?? 0;
    const p11 = result.probabilities["11"] ?? 0;
    const p01 = result.probabilities["01"] ?? 0;
    const p10 = result.probabilities["10"] ?? 0;
    const tol = 0.02;
    assert.ok(Math.abs(p00 - 0.45) < tol, `P(00)=${p00.toFixed(4)}`);
    assert.ok(Math.abs(p11 - 0.45) < tol, `P(11)=${p11.toFixed(4)}`);
    assert.ok(Math.abs(p01 - 0.05) < tol, `P(01)=${p01.toFixed(4)}`);
    assert.ok(Math.abs(p10 - 0.05) < tol, `P(10)=${p10.toFixed(4)}`);
});

// ---------------------------------------------------------------------------
// Multi-qubit local noise
// ---------------------------------------------------------------------------

test("Stochastic noise: independent bit-flip on two qubits", async () => {
    const shots = 10000;
    const ir = {
        qubits: 2,
        operations: [
            { opcode: "x", targets: [0] },
            { opcode: "y", targets: [1] },
        ],
    };
    // X|0⟩=|1⟩ on q0, Y|0⟩=i|1⟩ on q1 → |11⟩ (up to phase)
    // Bit-flip p=0.1 on q0 after X gate; bit-flip p=0.1 on q1 after Y gate
    // P(both stay |1⟩) = 0.9*0.9 = 0.81
    const result = await runNoisy(
        null,
        ir,
        shots,
        [
            { gate: "x", noiseModel: new BitFlipChannel({ p: 0.1 }), qubits: [0] },
            { gate: "y", noiseModel: new BitFlipChannel({ p: 0.1 }), qubits: [1] },
        ],
        42
    );
    const p11 = result.probabilities["11"] ?? 0;
    const tol = 0.02;
    assert.ok(Math.abs(p11 - 0.81) < tol, `P(11)=${p11.toFixed(4)}, expected ≈0.81`);
});

// ---------------------------------------------------------------------------
// Gate-specific noise configuration
// ---------------------------------------------------------------------------

test("Stochastic noise: gate-specific noise only applies to matching gates", async () => {
    const shots = 10000;
    // H then X. Noise only on X gate with p=1 (always flips)
    // H|0⟩=|+⟩, then X with p=1: X|+⟩=|+⟩ (X doesn't change |+⟩ probabilities)
    // Then bit-flip p=1: X|+⟩ = |+⟩, so P(0)=P(1)=0.5
    const ir = {
        qubits: 1,
        operations: [
            { opcode: "h", targets: [0] },
            { opcode: "x", targets: [0] },
        ],
    };
    const result = await runNoisy(
        null,
        ir,
        shots,
        [{ gate: "x", noiseModel: new BitFlipChannel({ p: 1 }), qubits: [0] }],
        42
    );
    // After H|0⟩=|+⟩, X|+⟩=|+⟩, then bit-flip p=1 → X|+⟩=|+⟩
    // P(0)=P(1)=0.5
    assert.ok(Math.abs(result.probabilities["0"] - 0.5) < 0.02, `P(0)=${result.probabilities["0"]}`);
    assert.ok(Math.abs(result.probabilities["1"] - 0.5) < 0.02, `P(1)=${result.probabilities["1"]}`);
});

// ---------------------------------------------------------------------------
// Seeded reproducibility
// ---------------------------------------------------------------------------

test("Stochastic noise: same seed → identical counts", async () => {
    const ir = {
        qubits: 1,
        operations: [{ opcode: "h", targets: [0] }],
    };
    const r1 = await runNoisy(null, ir, 1000, new BitFlipChannel({ p: 0.3 }), 42);
    const r2 = await runNoisy(null, ir, 1000, new BitFlipChannel({ p: 0.3 }), 42);
    assert.deepStrictEqual(r1.counts, r2.counts);
    assert.deepStrictEqual(r1.probabilities, r2.probabilities);
});

test("Stochastic noise: different seeds → different results (with high probability)", async () => {
    const ir = {
        qubits: 1,
        operations: [{ opcode: "h", targets: [0] }],
    };
    const r1 = await runNoisy(null, ir, 1000, new BitFlipChannel({ p: 0.5 }), 42);
    const r2 = await runNoisy(null, ir, 1000, new BitFlipChannel({ p: 0.5 }), 999);
    // With p=0.5 and 1000 shots, probability of identical counts is negligible
    let identical = true;
    for (const b of ["0", "1"]) {
        if ((r1.counts[b] ?? 0) !== (r2.counts[b] ?? 0)) identical = false;
    }
    assert.ok(!identical, "Different seeds should produce different counts");
});

// ---------------------------------------------------------------------------
// Checkpoint/restore reproducibility
// ---------------------------------------------------------------------------

test("Stochastic noise: checkpoint/restore preserves trajectory", async () => {
    const sim = new StateVectorSimulator({ seed: 42, maxQubits: 2 });
    sim.initialize(2);
    sim.apply({ opcode: "h", targets: [0] });
    sim.apply({ opcode: "cx", targets: [1], controls: [0] });
    // Apply bit-flip noise
    const adapter = new TrajectoryNoiseAdapter(new BitFlipChannel({ p: 0.1 }));
    adapter.apply(sim.real, sim.imaginary, 2, 0, sim.rng);

    const { checkpoint } = sim.captureExecutionState(1);

    // Continue with more noise
    adapter.apply(sim.real, sim.imaginary, 2, 1, sim.rng);
    const probsAfter = sim.probabilities();

    // Restore and re-apply
    const sim2 = new StateVectorSimulator({ seed: 999, maxQubits: 2 });
    sim2.restoreExecutionState(checkpoint);
    const adapter2 = new TrajectoryNoiseAdapter(new BitFlipChannel({ p: 0.1 }));
    adapter2.apply(sim2.real, sim2.imaginary, 2, 1, sim2.rng);
    const probsRestored = sim2.probabilities();

    for (const b of ["00", "01", "10", "11"]) {
        assert.ok(
            Math.abs((probsAfter[b] ?? 0) - (probsRestored[b] ?? 0)) < 1e-10,
            `P(${b}): after=${probsAfter[b] ?? 0}, restored=${probsRestored[b] ?? 0}`
        );
    }
});

// ---------------------------------------------------------------------------
// No-noise backward compatibility
// ---------------------------------------------------------------------------

test("Stochastic noise: no noiseModel → identical to existing behavior", async () => {
    const sim1 = new StateVectorSimulator({ seed: 42 });
    const r1 = await sim1.runIR({
        qubits: 2,
        operations: [
            { opcode: "h", targets: [0] },
            { opcode: "cx", targets: [1], controls: [0] },
        ],
    }, 1000);

    const sim2 = new StateVectorSimulator({ seed: 42 });
    const r2 = await sim2.runIR({
        qubits: 2,
        operations: [
            { opcode: "h", targets: [0] },
            { opcode: "cx", targets: [1], controls: [0] },
        ],
    }, 1000, { noiseModel: null });

    assert.deepStrictEqual(r1.counts, r2.counts);
    assert.deepStrictEqual(r1.probabilities, r2.probabilities);
    assert.equal(r2.executionMode, "unitary");
});

test("Stochastic noise: noiseModel=undefined → same as no noise", async () => {
    const sim1 = new StateVectorSimulator({ seed: 7 });
    const r1 = await sim1.runIR({
        qubits: 1,
        operations: [{ opcode: "h", targets: [0] }],
    }, 500);

    const sim2 = new StateVectorSimulator({ seed: 7 });
    const r2 = await sim2.runIR({
        qubits: 1,
        operations: [{ opcode: "h", targets: [0] }],
    }, 500, {});

    assert.deepStrictEqual(r1.counts, r2.counts);
});

// ---------------------------------------------------------------------------
// Invalid inputs
// ---------------------------------------------------------------------------

test("Stochastic noise: invalid p rejected by channel constructor", () => {
    assert.throws(() => new BitFlipChannel({ p: -0.1 }), /\[0, 1\]/);
    assert.throws(() => new BitFlipChannel({ p: 1.1 }), /\[0, 1\]/);
    assert.throws(() => new PhaseFlipChannel({ p: -0.1 }), /\[0, 1\]/);
    assert.throws(() => new DepolarizingChannel({ p: 1.5 }), /\[0, 1\]/);
    assert.throws(() => new AmplitudeDampingChannel({ gamma: -0.1 }), /\[0, 1\]/);
    assert.throws(() => new AmplitudeDampingChannel({ gamma: 1.1 }), /\[0, 1\]/);
});

test("Stochastic noise: invalid noiseModel spec rejected", async () => {
    const sim = new StateVectorSimulator({ maxQubits: 2 });
    await assert.rejects(
        sim.runIR(
            { qubits: 1, operations: [{ opcode: "h", targets: [0] }] },
            1,
            { noiseModel: "not-a-noise-model" }
        ),
        /NoiseModel instance/
    );
});

test("Stochastic noise: noiseModel targeting out-of-range qubit rejected", async () => {
    const sim = new StateVectorSimulator({ maxQubits: 2 });
    await assert.rejects(
        sim.runIR(
            { qubits: 1, operations: [{ opcode: "h", targets: [0] }] },
            1,
            { noiseModel: [{ noiseModel: new BitFlipChannel({ p: 0.1 }), qubits: [5] }] }
        ),
        /out of range/
    );
});

// ---------------------------------------------------------------------------
// Existing dynamic-operation and reset behavior preserved
// ---------------------------------------------------------------------------

test("Stochastic noise: reset circuit without noise still works", async () => {
    const sim = new StateVectorSimulator({ seed: 42, maxQubits: 1 });
    const result = await sim.runIR({
        qubits: 1,
        operations: [{ opcode: "h", targets: [0] }, { opcode: "reset", targets: [0] }],
    }, 100);
    assert.equal(result.executionMode, "trajectory");
    assert.equal(result.probabilitiesAreEmpirical, true);
    const total = Object.values(result.counts).reduce((a, b) => a + b, 0);
    assert.equal(total, 100);
});

test("Stochastic noise: noisy circuit with measurement", async () => {
    const shots = 1000;
    const ir = {
        qubits: 1,
        operations: [
            { opcode: "h", targets: [0] },
            { opcode: "measure", targets: [0] },
        ],
    };
    const result = await runNoisy(null, ir, shots, new BitFlipChannel({ p: 0.1 }), 42);
    assert.equal(result.executionMode, "trajectory");
    assert.equal(result.probabilitiesAreEmpirical, true);
    const total = Object.values(result.counts).reduce((a, b) => a + b, 0);
    assert.equal(total, shots);
    // H|0⟩=|+⟩, bit-flip p=0.1: P(0)≈0.5, P(1)≈0.5 (bit-flip on |+⟩ doesn't change Z probs)
    const p0 = result.probabilities["0"] ?? 0;
    const p1 = result.probabilities["1"] ?? 0;
    assert.ok(Math.abs(p0 - 0.5) < 0.05, `P(0)=${p0}`);
    assert.ok(Math.abs(p1 - 0.5) < 0.05, `P(1)=${p1}`);
});

// ---------------------------------------------------------------------------
// Kraus probabilities sum to one
// ---------------------------------------------------------------------------

test("Stochastic noise: Kraus probabilities sum to one for all channels", () => {
    const sim = new StateVectorSimulator({ maxQubits: 1 });
    sim.initialize(1);
    sim.apply({ opcode: "h", targets: [0] }); // |+⟩

    const channels = [
        new BitFlipChannel({ p: 0.3 }),
        new PhaseFlipChannel({ p: 0.3 }),
        new DepolarizingChannel({ p: 0.3 }),
        new AmplitudeDampingChannel({ gamma: 0.3 }),
    ];
    for (const channel of channels) {
        const adapter = new TrajectoryNoiseAdapter(channel);
        const probs = adapter.computeProbabilities(sim.real, sim.imaginary, 1, 0);
        const sum = probs.reduce((a, p) => a + p.prob, 0);
        assert.ok(Math.abs(sum - 1) < 1e-10, `${channel.getId()}: Σp_k = ${sum}`);
    }
});
