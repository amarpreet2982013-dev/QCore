"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const simModule = require("../../StateVectorSimulator");
const { StateVectorSimulator } = simModule;

const SQRT2 = Math.SQRT1_2;

// Memory budget large enough for 28-qubit state vector (4096 MB) + checkpoint (8192 MB) = 12288 MB
const MEMORY_BUDGET_28Q = 16384;
// Memory budget for 16-24 qubit tests
const MEMORY_BUDGET_MID = 2048;

// ---------------------------------------------------------------------------
// Memory estimation tests (no allocation, pure calculation)
// ---------------------------------------------------------------------------
test("estimateMemoryMB: returns correct structure for valid qubit counts", () => {
    for (const q of [1, 2, 3, 10, 12, 16, 20, 24, 28]) {
        const est = simModule.StateVectorSimulator.estimateMemoryMB(q);
        assert.equal(est.qubits, q);
        assert.equal(est.size, 1 << q);
        assert.equal(est.stateVectorBytes, est.size * 16);
        assert.ok(est.stateVectorMB > 0);
        assert.ok(est.checkpointMB > 0);
        assert.ok(est.peakMB > 0);
        assert.ok(Math.abs(est.peakMB - (est.stateVectorMB + est.checkpointMB)) < 0.001);
    }
});

test("estimateMemoryMB: memory grows exponentially with qubit count", () => {
    const est12 = simModule.StateVectorSimulator.estimateMemoryMB(12);
    const est28 = simModule.StateVectorSimulator.estimateMemoryMB(28);
    assert.ok(est28.stateVectorMB > est12.stateVectorMB * 60000);
    assert.ok(est28.stateVectorMB > 2000); // ~2 GB per array
    assert.ok(est28.peakMB > 4000); // ~4 GB total (state vector + checkpoint copy)
});

test("estimateMemoryMB: rejects invalid qubit counts", () => {
    assert.throws(() => simModule.StateVectorSimulator.estimateMemoryMB(0), /positive integer/);
    assert.throws(() => simModule.StateVectorSimulator.estimateMemoryMB(-1), /positive integer/);
    assert.throws(() => simModule.StateVectorSimulator.estimateMemoryMB(1.5), /positive integer/);
    assert.throws(() => simModule.StateVectorSimulator.estimateMemoryMB(31), /integer overflow/);
    assert.throws(() => simModule.StateVectorSimulator.estimateMemoryMB(100), /integer overflow/);
    assert.throws(() => simModule.StateVectorSimulator.estimateMemoryMB(29), /exceeds the maximum supported/);
});

// ---------------------------------------------------------------------------
// Qubit count validation: 12, 16, 20, 24, 28 accepted; >28 rejected
// ---------------------------------------------------------------------------
test("runIR: accepts qubit counts 12 through 28 (sparse unitary)", async () => {
    for (const q of [12, 16, 20, 24, 28]) {
        const sim = new StateVectorSimulator(undefined, undefined, { maxQubits: 28, memoryBudgetMB: MEMORY_BUDGET_28Q });
        const result = await sim.runIR({
            qubits: q,
            operations: [{ opcode: "h", targets: [0] }],
        }, 1);
        assert.equal(sim.qubits, q);
        assert.equal(result.executionMode, "unitary");
        // H on q[0]: |+0...0>, 2 non-zero amplitudes at indices 0 and 1
        const zeroAmp = Math.hypot(sim.real[0], sim.imaginary[0]);
        const oneAmp = Math.hypot(sim.real[1], sim.imaginary[1]);
        assert.ok(Math.abs(zeroAmp - SQRT2) < 1e-12, `q=${q}: amplitude at |0...0⟩ should be 1/√2`);
        assert.ok(Math.abs(oneAmp - SQRT2) < 1e-12, `q=${q}: amplitude at |10...0⟩ should be 1/√2`);
        // All other amplitudes should be ~0 (check a few)
        assert.ok(Math.abs(sim.real[2]) < 1e-12, `q=${q}: amplitude at index 2 should be ~0`);
        assert.ok(Math.abs(sim.real[sim.real.length - 1]) < 1e-12, `q=${q}: last amplitude should be ~0`);
    }
});

test("runIR: rejects qubit count above maxQubits", async () => {
    const sim = new StateVectorSimulator(undefined, undefined, { maxQubits: 12 });
    await assert.rejects(
        sim.runIR({ qubits: 13, operations: [] }),
        /supports 1–12 qubits/
    );
});

test("runIR: rejects qubit count above MAX_SUPPORTED_QUBITS (28)", async () => {
    const sim = new StateVectorSimulator(undefined, undefined, { maxQubits: 28, memoryBudgetMB: MEMORY_BUDGET_28Q });
    await assert.rejects(
        sim.runIR({ qubits: 29, operations: [] }),
        /supports 1–28 qubits/
    );
});

test("runIR: rejects qubit count 0", async () => {
    const sim = new StateVectorSimulator(undefined, undefined, { maxQubits: 28, memoryBudgetMB: MEMORY_BUDGET_28Q });
    await assert.rejects(
        sim.runIR({ qubits: 0, operations: [] }),
        /supports 1–28 qubits/
    );
});

// ---------------------------------------------------------------------------
// Memory budget rejection
// ---------------------------------------------------------------------------
test("runIR: rejects when state vector exceeds memory budget", async () => {
    const sim = new StateVectorSimulator(undefined, undefined, { maxQubits: 28, memoryBudgetMB: 1 });
    await assert.rejects(
        sim.runIR({ qubits: 28, operations: [{ opcode: "h", targets: [0] }] }),
        /exceeds the memory budget/
    );
});

test("runIR: accepts when within memory budget", async () => {
    const sim = new StateVectorSimulator(undefined, undefined, { maxQubits: 28, memoryBudgetMB: 100 });
    const result = await sim.runIR({
        qubits: 16,
        operations: [{ opcode: "h", targets: [0] }],
    }, 1);
    assert.equal(result.executionMode, "unitary");
});

test("initialize: rejects when state vector exceeds memory budget", () => {
    const sim = new StateVectorSimulator(undefined, undefined, { maxQubits: 28, memoryBudgetMB: 1 });
    assert.throws(() => sim.initialize(28), /exceeds the memory budget/);
});

test("initialize: accepts within memory budget", () => {
    const sim = new StateVectorSimulator(undefined, undefined, { maxQubits: 28, memoryBudgetMB: 100 });
    sim.initialize(16);
    assert.equal(sim.qubits, 16);
    assert.equal(sim.real.length, 1 << 16);
    assert.equal(sim.imaginary.length, 1 << 16);
});

// ---------------------------------------------------------------------------
// State normalization at larger sizes (sparse states only to avoid OOM)
// ---------------------------------------------------------------------------
test("normalization: state remains normalized at 16, 20, 24 qubits", async () => {
    for (const q of [16, 20, 24]) {
        const sim = new StateVectorSimulator(undefined, undefined, { maxQubits: 28, memoryBudgetMB: MEMORY_BUDGET_MID });
        // H on q[0], CX(0,1): |0...00> + |0...011> (q[0] and q[1] both 1 in second term)
        const result = await sim.runIR({
            qubits: q,
            operations: [
                { opcode: "h", targets: [0] },
                { opcode: "cx", targets: [1], controls: [0] },
            ],
        }, 1);
        // Only 2 non-zero probabilities
        let norm = 0;
        for (const p of Object.values(result.probabilities)) {
            norm += p;
        }
        assert.ok(Math.abs(norm - 1) < 1e-10, `Qubit count ${q}: sum P = ${norm}, expected 1`);
        // Basis states: index 0 = "0...000", index 3 = "0...011" (q[0]=1, q[1]=1)
        const zeroKey = "0".repeat(q);
        const threeKey = "0".repeat(q - 2) + "11";
        assert.ok(Math.abs(result.probabilities[zeroKey] - 0.5) < 1e-12, `q=${q}: P(${zeroKey}) should be 0.5`);
        assert.ok(Math.abs(result.probabilities[threeKey] - 0.5) < 1e-12, `q=${q}: P(${threeKey}) should be 0.5`);
    }
});

test("normalization: state remains normalized at 28 qubits (single controlled test)", async () => {
    const sim = new StateVectorSimulator(undefined, undefined, { maxQubits: 28, memoryBudgetMB: MEMORY_BUDGET_28Q });
    // Single H on q[0]: only 2 non-zero amplitudes, sparse
    const result = await sim.runIR({ qubits: 28, operations: [{ opcode: "h", targets: [0] }] }, 1);
    let norm = 0;
    for (const p of Object.values(result.probabilities)) {
        norm += p;
    }
    assert.ok(Math.abs(norm - 1) < 1e-10, `28 qubits: sum P = ${norm}, expected 1`);
    assert.ok(Math.abs(result.probabilities["0".repeat(28)] - 0.5) < 1e-12);
    assert.ok(Math.abs(result.probabilities["0".repeat(27) + "1"] - 0.5) < 1e-12);
});

// ---------------------------------------------------------------------------
// Gate operations at 28 qubits (sparse states)
// ---------------------------------------------------------------------------
test("gate operations: CX works correctly at 28 qubits", async () => {
    const sim = new StateVectorSimulator(undefined, undefined, { maxQubits: 28, memoryBudgetMB: MEMORY_BUDGET_28Q });
    // H on q[0], then CX(0, 27): control q[0] in superposition, target q[27] flips when q[0]=1
    const result = await sim.runIR({
        qubits: 28,
        operations: [
            { opcode: "h", targets: [0] },
            { opcode: "cx", targets: [27], controls: [0] },
        ],
    }, 1);
    // P(0...00) = 0.5, P(10...01) = 0.5 (index 1 | (1<<27) = 1 + 134217728 = 134217729)
    const zeroKey = "0".repeat(28);
    // Index = 1 (q[0]=1) OR'd with (1<<27) (q[27]=1) = 134217729
    // Binary string: q[27] is the leftmost bit (MSB), q[0] is the rightmost (LSB)
    // So the string is "1" + "0".repeat(26) + "1"
    const oneKey = "1" + "0".repeat(26) + "1";
    assert.ok(Math.abs(result.probabilities[zeroKey] - 0.5) < 1e-12);
    assert.ok(Math.abs(result.probabilities[oneKey] - 0.5) < 1e-12);
    // Verify via direct amplitude access (avoid probabilities() re-computation)
    const idxOneKey = 1 | (1 << 27);
    const amp0 = Math.hypot(sim.real[0], sim.imaginary[0]);
    const amp1 = Math.hypot(sim.real[idxOneKey], sim.imaginary[idxOneKey]);
    assert.ok(Math.abs(amp0 - SQRT2) < 1e-12);
    assert.ok(Math.abs(amp1 - SQRT2) < 1e-12);
});

test("gate operations: Toffoli (CCX) works at 28 qubits", async () => {
    const sim = new StateVectorSimulator(undefined, undefined, { maxQubits: 28, memoryBudgetMB: MEMORY_BUDGET_28Q });
    // X on q[0], X on q[1], then CCX(0,1,2) flips q[2]
    const result = await sim.runIR({
        qubits: 28,
        operations: [
            { opcode: "x", targets: [0] },
            { opcode: "x", targets: [1] },
            { opcode: "ccx", targets: [2], controls: [0, 1] },
        ],
    }, 1);
    // |1110...0>: q[0]=1, q[1]=1, q[2]=1, rest 0 → index 7
    const index = 1 | (1 << 1) | (1 << 2); // binary 111 = 7
    const amp = Math.hypot(sim.real[index], sim.imaginary[index]);
    assert.ok(Math.abs(amp - 1) < 1e-12, `Amplitude at index ${index} should be 1`);
    // All other amplitudes should be ~0 (sample a few)
    assert.ok(Math.abs(sim.real[0]) < 1e-12, "Amplitude at |0...0⟩ should be ~0");
    assert.ok(Math.abs(sim.real[1]) < 1e-12, "Amplitude at |10...0⟩ should be ~0");
    assert.ok(Math.abs(sim.real[sim.real.length - 1]) < 1e-12, "Amplitude at last index should be ~0");
});

// ---------------------------------------------------------------------------
// Measurement and sampling at larger sizes (sparse states)
// ---------------------------------------------------------------------------
test("measurement: Born rule probabilities at 16 qubits", async () => {
    const sim = new StateVectorSimulator(undefined, undefined, { seed: 42, maxQubits: 28, memoryBudgetMB: MEMORY_BUDGET_MID });
    const result = await sim.runIR({
        qubits: 16,
        operations: [{ opcode: "h", targets: [0] }],
    }, 1024);
    const zeroState = "0".repeat(16);
    const oneState = "0".repeat(15) + "1";
    const p0 = result.probabilities[zeroState] ?? 0;
    const p1 = result.probabilities[oneState] ?? 0;
    assert.ok(Math.abs(p0 - 0.5) < 1e-12);
    assert.ok(Math.abs(p1 - 0.5) < 1e-12);
    assert.ok(Math.abs(p0 + p1 - 1) < 1e-12);
    const total = Object.values(result.counts).reduce((a, b) => a + b, 0);
    assert.equal(total, 1024);
});

// ---------------------------------------------------------------------------
// Checkpoint and restore at larger sizes
// ---------------------------------------------------------------------------
test("checkpoint/restore: works at 16 qubits", async () => {
    const sim = new StateVectorSimulator(undefined, undefined, { seed: 7, maxQubits: 28, memoryBudgetMB: MEMORY_BUDGET_MID });
    sim.initialize(16);
    sim.apply({ opcode: "h", targets: [0] });
    sim.apply({ opcode: "cx", targets: [1], controls: [0] });

    const cp = sim.captureExecutionState(1);
    assert.equal(cp.checkpoint.qubits, 16);
    assert.equal(cp.checkpoint.real.length, 1 << 16);
    assert.equal(cp.checkpoint.imaginary.length, 1 << 16);

    const sim2 = new StateVectorSimulator(undefined, undefined, { seed: 7, maxQubits: 28, memoryBudgetMB: MEMORY_BUDGET_MID });
    sim2.restoreExecutionState(cp.checkpoint);
    assert.equal(sim2.qubits, 16);
    assert.deepEqual(Array.from(sim2.real), Array.from(cp.checkpoint.real));
    assert.deepEqual(Array.from(sim2.imaginary), Array.from(cp.checkpoint.imaginary));
    assert.deepEqual(sim2.probabilities(), sim.probabilities());
});

test("checkpoint/restore: rejected when checkpoint exceeds memory budget", () => {
    const sim = new StateVectorSimulator(undefined, undefined, { maxQubits: 28, memoryBudgetMB: 1 });
    // 24 qubits checkpoint ~256 MB JS heap, exceeds 1 MB budget
    assert.throws(() => sim.initialize(24), /exceeds the memory budget/);
});

// ---------------------------------------------------------------------------
// Reproducibility with seeded RNG
// ---------------------------------------------------------------------------
test("reproducibility: same seed produces identical results at 20 qubits", async () => {
    const circuit = {
        qubits: 20,
        operations: [
            { opcode: "h", targets: [0] },
            { opcode: "cx", targets: [1], controls: [0] },
            { opcode: "h", targets: [2] },
        ],
    };
    const results = [];
    for (let i = 0; i < 3; i++) {
        const sim = new StateVectorSimulator(undefined, undefined, { seed: 12345, maxQubits: 28, memoryBudgetMB: MEMORY_BUDGET_MID });
        results.push(await sim.runIR(circuit, 1024));
    }
    for (let i = 1; i < results.length; i++) {
        assert.deepEqual(results[i].counts, results[0].counts, `Run ${i} counts differ`);
        assert.deepEqual(results[i].probabilities, results[0].probabilities, `Run ${i} probabilities differ`);
    }
});

// ---------------------------------------------------------------------------
// Regression: existing 12-qubit behavior preserved
// ---------------------------------------------------------------------------
test("regression: Bell state at 2 qubits still works exactly as before", async () => {
    const sim = new StateVectorSimulator(); // default maxQubits = 12
    const result = await sim.runIR({
        qubits: 2,
        operations: [
            { opcode: "h", targets: [0] },
            { opcode: "cx", targets: [1], controls: [0] },
        ],
    }, 1);
    assert.equal(result.executionMode, "unitary");
    assert.ok(Math.abs(result.probabilities["00"] - 0.5) < 1e-12);
    assert.ok(Math.abs(result.probabilities["11"] - 0.5) < 1e-12);
    assert.ok(Math.abs(result.probabilities["01"] ?? 0) < 1e-12);
    assert.ok(Math.abs(result.probabilities["10"] ?? 0) < 1e-12);
});

test("regression: default maxQubits is still 12", () => {
    const sim = new StateVectorSimulator();
    assert.equal(sim.maxQubits, 12);
});

test("regression: maxQubits can be overridden via options", () => {
    const sim = new StateVectorSimulator(undefined, undefined, { maxQubits: 28 });
    assert.equal(sim.maxQubits, 28);
});

test("regression: memoryBudgetMB defaults to 1024 MB", () => {
    const sim = new StateVectorSimulator();
    assert.equal(sim.memoryBudgetMB, 1024);
});

test("regression: memoryBudgetMB can be overridden via options", () => {
    const sim = new StateVectorSimulator(undefined, undefined, { memoryBudgetMB: 500 });
    assert.equal(sim.memoryBudgetMB, 500);
});

// ---------------------------------------------------------------------------
// Regression: measurement, reset, and dynamic circuits still work
// ---------------------------------------------------------------------------
test("regression: measurement trajectory at 2 qubits", async () => {
    const sim = new StateVectorSimulator(undefined, undefined, { seed: 99, maxQubits: 12 });
    const result = await sim.runIR({
        qubits: 1,
        operations: [{ opcode: "h", targets: [0] }, { opcode: "measure", targets: [0] }],
    }, 512);
    assert.equal(result.executionMode, "trajectory");
    assert.equal(result.stateVectorAvailable, false);
    assert.equal(result.probabilitiesAreEmpirical, true);
    const p0 = result.counts["0"] ?? 0;
    const p1 = result.counts["1"] ?? 0;
    assert.ok(p0 > 200 && p0 < 312);
    assert.ok(p1 > 200 && p1 < 312);
});

test("regression: reset collapses to |0> at 2 qubits", async () => {
    const sim = new StateVectorSimulator(undefined, undefined, { seed: 77, maxQubits: 12 });
    const result = await sim.runIR({
        qubits: 1,
        operations: [{ opcode: "h", targets: [0] }, { opcode: "reset", targets: [0] }],
    }, 512);
    assert.equal(result.executionMode, "trajectory");
    assert.ok((result.counts["0"] ?? 0) > 500);
    assert.ok((result.counts["1"] ?? 0) < 12);
});
