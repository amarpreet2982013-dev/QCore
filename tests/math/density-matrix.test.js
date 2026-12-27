"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { DensityMatrixSimulator } = require("../../DensityMatrixSimulator");
const { StateVectorSimulator } = require("../../StateVectorSimulator");
const { defaultEngineRegistry } = require("../../EngineRegistry");

// ---------------------------------------------------------------------------
// Memory estimation (no allocation, pure calculation)
// ---------------------------------------------------------------------------
test("DensityMatrixSimulator.estimateMemoryMB: returns correct structure", () => {
    for (const q of [1, 2, 3, 5, 8, 10]) {
        const est = DensityMatrixSimulator.estimateMemoryMB(q);
        assert.equal(est.qubits, q);
        assert.equal(est.dim, 1 << q);
        assert.equal(est.size, (1 << q) * (1 << q));
        assert.equal(est.stateVectorBytes, est.size * 16);
        assert.ok(est.stateVectorMB > 0);
        assert.ok(est.checkpointMB > 0);
        assert.ok(est.peakMB > 0);
        assert.ok(Math.abs(est.peakMB - (est.stateVectorMB + est.checkpointMB)) < 0.001);
    }
});

test("DensityMatrixSimulator.estimateMemoryMB: memory grows as 4^n", () => {
    const est5 = DensityMatrixSimulator.estimateMemoryMB(5);
    const est10 = DensityMatrixSimulator.estimateMemoryMB(10);
    assert.ok(est10.stateVectorMB > est5.stateVectorMB * 1000);
});

test("DensityMatrixSimulator.estimateMemoryMB: rejects invalid qubit counts", () => {
    assert.throws(() => DensityMatrixSimulator.estimateMemoryMB(0), /positive integer/);
    assert.throws(() => DensityMatrixSimulator.estimateMemoryMB(-1), /positive integer/);
    assert.throws(() => DensityMatrixSimulator.estimateMemoryMB(1.5), /positive integer/);
    assert.throws(() => DensityMatrixSimulator.estimateMemoryMB(31), /integer overflow/);
    assert.throws(() => DensityMatrixSimulator.estimateMemoryMB(11), /exceeds the maximum supported/);
});

// ---------------------------------------------------------------------------
// Initialization and basic properties
// ---------------------------------------------------------------------------
test("DensityMatrixSimulator: initializes to |0...0⟩⟨0...0|", () => {
    for (const q of [1, 2, 3, 4]) {
        const sim = new DensityMatrixSimulator(undefined, undefined, { maxQubits: 10 });
        sim.initialize(q);
        assert.equal(sim.qubits, q);
        assert.equal(sim.dim, 1 << q);
        assert.equal(sim.size, (1 << q) * (1 << q));
        assert.ok(Math.abs(sim.real[0] - 1) < 1e-12);
        assert.ok(Math.abs(sim.imaginary[0]) < 1e-12);
        if (sim.size > 1) {
            assert.ok(Math.abs(sim.real[1]) < 1e-12);
            assert.ok(Math.abs(sim.imaginary[1]) < 1e-12);
        }
    }
});

test("DensityMatrixSimulator: trace equals 1 after initialization", () => {
    const sim = new DensityMatrixSimulator(undefined, undefined, { maxQubits: 10 });
    sim.initialize(4);
    assert.ok(Math.abs(sim.trace() - 1) < 1e-12);
});

test("DensityMatrixSimulator: trace equals 1 after unitary gates", () => {
    const sim = new DensityMatrixSimulator(undefined, undefined, { maxQubits: 10 });
    sim.initialize(3);
    sim.apply({ opcode: "h", targets: [0] });
    sim.apply({ opcode: "cx", targets: [1], controls: [0] });
    sim.apply({ opcode: "z", targets: [2] });
    assert.ok(Math.abs(sim.trace() - 1) < 1e-10);
});

test("DensityMatrixSimulator: is Hermitian after unitary gates", () => {
    const sim = new DensityMatrixSimulator(undefined, undefined, { maxQubits: 10 });
    sim.initialize(3);
    sim.apply({ opcode: "h", targets: [0] });
    sim.apply({ opcode: "cx", targets: [1], controls: [0] });
    sim.apply({ opcode: "t", targets: [2] });
    assert.ok(sim.isHermitian(1e-10));
});

// ---------------------------------------------------------------------------
// Unitary gate correctness
// ---------------------------------------------------------------------------
test("DensityMatrixSimulator: H gate on |0⟩ creates |+⟩⟨+|", () => {
    const sim = new DensityMatrixSimulator(undefined, undefined, { maxQubits: 10 });
    sim.initialize(1);
    sim.apply({ opcode: "h", targets: [0] });
    assert.ok(Math.abs(sim.real[0] - 0.5) < 1e-12);
    assert.ok(Math.abs(sim.real[1] - 0.5) < 1e-12);
    assert.ok(Math.abs(sim.real[2] - 0.5) < 1e-12);
    assert.ok(Math.abs(sim.real[3] - 0.5) < 1e-12);
    assert.ok(Math.abs(sim.imaginary[0]) < 1e-12);
    assert.ok(Math.abs(sim.imaginary[1]) < 1e-12);
});

test("DensityMatrixSimulator: X gate flips |0⟩ to |1⟩", () => {
    const sim = new DensityMatrixSimulator(undefined, undefined, { maxQubits: 10 });
    sim.initialize(1);
    sim.apply({ opcode: "x", targets: [0] });
    assert.ok(Math.abs(sim.real[0]) < 1e-12);
    assert.ok(Math.abs(sim.real[3] - 1) < 1e-12);
});

test("DensityMatrixSimulator: Z gate adds phase to |1⟩", () => {
    const sim = new DensityMatrixSimulator(undefined, undefined, { maxQubits: 10 });
    sim.initialize(1);
    sim.apply({ opcode: "h", targets: [0] });
    sim.apply({ opcode: "z", targets: [0] });
    assert.ok(Math.abs(sim.real[0] - 0.5) < 1e-12);
    assert.ok(Math.abs(sim.real[1] - (-0.5)) < 1e-12);
    assert.ok(Math.abs(sim.real[3] - 0.5) < 1e-12);
});

test("DensityMatrixSimulator: CNOT creates entanglement", () => {
    const sim = new DensityMatrixSimulator(undefined, undefined, { maxQubits: 10 });
    sim.initialize(2);
    sim.apply({ opcode: "h", targets: [0] });
    sim.apply({ opcode: "cx", targets: [1], controls: [0] });
    assert.ok(Math.abs(sim.real[0] - 0.5) < 1e-12);
    assert.ok(Math.abs(sim.real[3] - 0.5) < 1e-12);
    assert.ok(Math.abs(sim.real[3] - 0.5) < 1e-12);
    assert.ok(Math.abs(sim.real[3] - 0.5) < 1e-12);
    assert.ok(Math.abs(sim.real[1]) < 1e-12);
    assert.ok(Math.abs(sim.real[2]) < 1e-12);
});

// ---------------------------------------------------------------------------
// Equivalence with state-vector for pure states
// ---------------------------------------------------------------------------
test("DensityMatrixSimulator: matches state-vector for Bell state", async () => {
    const sv = new StateVectorSimulator({ maxQubits: 10 });
    const svResult = await sv.runIR({
        qubits: 2,
        operations: [
            { opcode: "h", targets: [0] },
            { opcode: "cx", targets: [1], controls: [0] },
        ],
    }, 1);

    const dm = new DensityMatrixSimulator(undefined, undefined, { maxQubits: 10 });
    const dmResult = await dm.runIR({
        qubits: 2,
        operations: [
            { opcode: "h", targets: [0] },
            { opcode: "cx", targets: [1], controls: [0] },
        ],
    }, 1);

    for (const basis of ["00", "01", "10", "11"]) {
        const svP = svResult.probabilities[basis] ?? 0;
        const dmP = dmResult.probabilities[basis] ?? 0;
        assert.ok(Math.abs(svP - dmP) < 1e-10, `P(${basis}): SV=${svP}, DM=${dmP}`);
    }
});

test("DensityMatrixSimulator: matches state-vector for GHZ state", async () => {
    const sv = new StateVectorSimulator({ maxQubits: 10 });
    const svResult = await sv.runIR({
        qubits: 3,
        operations: [
            { opcode: "h", targets: [0] },
            { opcode: "cx", targets: [1], controls: [0] },
            { opcode: "cx", targets: [2], controls: [1] },
        ],
    }, 1);

    const dm = new DensityMatrixSimulator(undefined, undefined, { maxQubits: 10 });
    const dmResult = await dm.runIR({
        qubits: 3,
        operations: [
            { opcode: "h", targets: [0] },
            { opcode: "cx", targets: [1], controls: [0] },
            { opcode: "cx", targets: [2], controls: [1] },
        ],
    }, 1);

    for (const basis of ["000", "001", "010", "011", "100", "101", "110", "111"]) {
        const svP = svResult.probabilities[basis] ?? 0;
        const dmP = dmResult.probabilities[basis] ?? 0;
        assert.ok(Math.abs(svP - dmP) < 1e-10, `P(${basis}): SV=${svP}, DM=${dmP}`);
    }
});

// ---------------------------------------------------------------------------
// Measurement
// ---------------------------------------------------------------------------
test("DensityMatrixSimulator: measurement of |0⟩ always gives 0", () => {
    const sim = new DensityMatrixSimulator(undefined, undefined, { maxQubits: 10, seed: 42 });
    sim.initialize(1);
    for (let i = 0; i < 100; i++) {
        const result = sim.measureNow(0);
        assert.strictEqual(result, 0);
    }
});

test("DensityMatrixSimulator: measurement of |+⟩ gives 0 or 1", () => {
    const sim = new DensityMatrixSimulator(undefined, undefined, { maxQubits: 10, seed: 42 });
    sim.initialize(1);
    sim.apply({ opcode: "h", targets: [0] });
    let zeros = 0, ones = 0;
    for (let i = 0; i < 100; i++) {
        sim.initialize(1);
        sim.apply({ opcode: "h", targets: [0] });
        const result = sim.measureNow(0);
        if (result === 0) zeros++;
        else ones++;
    }
    assert.ok(zeros > 20 && zeros < 80, `zeros=${zeros}`);
    assert.ok(ones > 20 && ones < 80, `ones=${ones}`);
    assert.equal(zeros + ones, 100);
});

test("DensityMatrixSimulator: measurement collapses state", () => {
    const sim = new DensityMatrixSimulator(undefined, undefined, { maxQubits: 10, seed: 7 });
    sim.initialize(1);
    sim.apply({ opcode: "h", targets: [0] });
    const result = sim.measureNow(0);
    const trace = sim.trace();
    assert.ok(Math.abs(trace - 1) < 1e-10);
    const probs = sim.probabilities();
    const basis = result.toString();
    assert.ok(Math.abs(probs[basis] - 1) < 1e-6, `P(${basis}) = ${probs[basis]}`);
});

// ---------------------------------------------------------------------------
// Reset
// ---------------------------------------------------------------------------
test("DensityMatrixSimulator: reset collapses to |0⟩", () => {
    const sim = new DensityMatrixSimulator(undefined, undefined, { maxQubits: 10, seed: 77 });
    sim.initialize(1);
    sim.apply({ opcode: "h", targets: [0] });
    sim.apply({ opcode: "reset", targets: [0] });
    const probs = sim.probabilities();
    assert.ok(Math.abs(probs["0"] - 1) < 1e-6, `P(0) = ${probs["0"]}`);
    assert.ok(Math.abs(probs["1"] ?? 0) < 1e-6, `P(1) = ${probs["1"]}`);
});

// ---------------------------------------------------------------------------
// Partial trace / reduced density matrix
// ---------------------------------------------------------------------------
test("DensityMatrixSimulator: reduced density matrix of |0⟩⟨0|", () => {
    const sim = new DensityMatrixSimulator(undefined, undefined, { maxQubits: 10 });
    sim.initialize(2);
    const reg = sim.registerBloch(0);
    assert.ok(Math.abs(reg.zero - 1) < 1e-12);
    assert.ok(Math.abs(reg.one) < 1e-12);
    assert.ok(Math.abs(reg.bloch.x) < 1e-12);
    assert.ok(Math.abs(reg.bloch.y) < 1e-12);
    assert.ok(Math.abs(reg.bloch.z - 1) < 1e-12);
});

test("DensityMatrixSimulator: reduced density matrix of |+⟩", () => {
    const sim = new DensityMatrixSimulator(undefined, undefined, { maxQubits: 10 });
    sim.initialize(1);
    sim.apply({ opcode: "h", targets: [0] });
    const reg = sim.registerBloch(0);
    assert.ok(Math.abs(reg.zero - 0.5) < 1e-12);
    assert.ok(Math.abs(reg.one - 0.5) < 1e-12);
    assert.ok(Math.abs(reg.bloch.x - 1) < 1e-12, `x=${reg.bloch.x}`);
    assert.ok(Math.abs(reg.bloch.y) < 1e-12);
    assert.ok(Math.abs(reg.bloch.z) < 1e-12);
});

// ---------------------------------------------------------------------------
// Purity
// ---------------------------------------------------------------------------
test("DensityMatrixSimulator: purity of pure state = 1", () => {
    const sim = new DensityMatrixSimulator(undefined, undefined, { maxQubits: 10 });
    sim.initialize(3);
    sim.apply({ opcode: "h", targets: [0] });
    sim.apply({ opcode: "cx", targets: [1], controls: [0] });
    assert.ok(Math.abs(sim.purity() - 1) < 1e-10, `purity = ${sim.purity()}`);
});

test("DensityMatrixSimulator: purity of maximally mixed state = 1/dim", () => {
    const sim = new DensityMatrixSimulator(undefined, undefined, { maxQubits: 10 });
    sim.initialize(2);
    const dim = sim.dim;
    for (let i = 0; i < dim; i++) {
        sim.real[i * dim + i] = 0.25;
    }
    assert.ok(Math.abs(sim.trace() - 1) < 1e-12);
    assert.ok(Math.abs(sim.purity() - 0.25) < 1e-12, `purity = ${sim.purity()}`);
});

// ---------------------------------------------------------------------------
// Hermiticity check
// ---------------------------------------------------------------------------
test("DensityMatrixSimulator: isHermitian returns true for valid states", () => {
    const sim = new DensityMatrixSimulator(undefined, undefined, { maxQubits: 10 });
    sim.initialize(3);
    sim.apply({ opcode: "h", targets: [0] });
    sim.apply({ opcode: "cx", targets: [1], controls: [0] });
    sim.apply({ opcode: "t", targets: [2] });
    assert.ok(sim.isHermitian(1e-10));
});

// ---------------------------------------------------------------------------
// Engine registry integration
// ---------------------------------------------------------------------------
test("DensityMatrixSimulator: registered in default engine registry", () => {
    assert.ok(defaultEngineRegistry.hasEngine("density-matrix"));
    const meta = defaultEngineRegistry.getEngineMetadata("density-matrix");
    assert.equal(meta.id, "density-matrix");
    assert.equal(meta.name, "QStudio Density-Matrix Simulator");
    assert.ok(Array.isArray(meta.capabilities));
    assert.ok(meta.capabilities.length > 0);
    assert.ok(meta.limits.maxQubits <= 10);
});

test("DensityMatrixSimulator: createEngine('density-matrix') works", async () => {
    const sim = defaultEngineRegistry.createEngine("density-matrix", { seed: 42, maxQubits: 5 });
    assert.ok(sim instanceof DensityMatrixSimulator);
    assert.equal(sim.maxQubits, 5);

    const ir = {
        qubits: 2,
        operations: [
            { opcode: "h", targets: [0] },
            { opcode: "cx", targets: [1], controls: [0] },
        ],
    };
    const result = await sim.runIR(ir, 1);
    assert.equal(result.executionMode, "unitary");
    assert.equal(result.stateVectorAvailable, false);
    assert.ok(Math.abs(result.probabilities["00"] - 0.5) < 1e-12);
    assert.ok(Math.abs(result.probabilities["11"] - 0.5) < 1e-12);
});

test("DensityMatrixSimulator: getLimits returns correct values", () => {
    const sim = new DensityMatrixSimulator(undefined, undefined, {});
    const limits = sim.getLimits();
    assert.equal(limits.maxQubits, 10);
    assert.equal(limits.engineType, "density-matrix");
    assert.equal(limits.memoryBudgetMB, 256);
});

test("DensityMatrixSimulator: supportsGate returns correct results", () => {
    const sim = new DensityMatrixSimulator(undefined, undefined, {});
    const supported = ["h", "x", "y", "z", "s", "t", "sdg", "tdg", "rx", "ry", "rz", "u1", "u3", "cx", "cz", "ccx", "swap", "measure", "reset"];
    for (const op of supported) {
        assert.ok(sim.supportsGate(op), `Expected ${op} to be supported`);
    }
});

// ---------------------------------------------------------------------------
// Reproducibility with seeded RNG
// ---------------------------------------------------------------------------
test("DensityMatrixSimulator: same seed produces identical results", async () => {
    const circuit = {
        qubits: 3,
        operations: [
            { opcode: "h", targets: [0] },
            { opcode: "cx", targets: [1], controls: [0] },
            { opcode: "h", targets: [2] },
        ],
    };
    const results = [];
    for (let i = 0; i < 3; i++) {
        const sim = new DensityMatrixSimulator(undefined, undefined, { seed: 12345, maxQubits: 10 });
        results.push(await sim.runIR(circuit, 1024));
    }
    for (let i = 1; i < results.length; i++) {
        assert.deepEqual(results[i].counts, results[0].counts, `Run ${i} counts differ`);
        assert.deepEqual(results[i].probabilities, results[0].probabilities, `Run ${i} probabilities differ`);
    }
});

// ---------------------------------------------------------------------------
// Regression: existing state-vector simulator unaffected
// ---------------------------------------------------------------------------
test("DensityMatrixSimulator: state-vector simulator still works", async () => {
    const sim = new StateVectorSimulator({ maxQubits: 12 });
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
});

// ---------------------------------------------------------------------------
// Checkpoint and restore
// ---------------------------------------------------------------------------
test("DensityMatrixSimulator: checkpoint/restore at 4 qubits", async () => {
    const sim = new DensityMatrixSimulator(undefined, undefined, { seed: 99, maxQubits: 10, memoryBudgetMB: 256 });
    sim.initialize(4);
    sim.apply({ opcode: "h", targets: [0] });
    sim.apply({ opcode: "cx", targets: [1], controls: [0] });

    const cp = sim.captureExecutionState(1);
    assert.equal(cp.checkpoint.qubits, 4);
    assert.equal(cp.checkpoint.real.length, 4 * 4 * 4 * 4);
    assert.ok(cp.checkpoint.real instanceof Float64Array);

    const sim2 = new DensityMatrixSimulator(undefined, undefined, { seed: 99, maxQubits: 10, memoryBudgetMB: 256 });
    sim2.restoreExecutionState(cp.checkpoint);
    assert.equal(sim2.qubits, 4);
    assert.deepEqual(Array.from(sim2.real), Array.from(cp.checkpoint.real));
    assert.deepEqual(Array.from(sim2.imaginary), Array.from(cp.checkpoint.imaginary));
    assert.deepEqual(sim2.probabilities(), sim.probabilities());
});

test("DensityMatrixSimulator: checkpoint/restore preserves measurement outcome", async () => {
    const sim = new DensityMatrixSimulator(undefined, undefined, { seed: 55, maxQubits: 10, memoryBudgetMB: 256 });
    sim.initialize(2);
    sim.apply({ opcode: "h", targets: [0] });
    const outcome = sim.measureNow(0);
    const probsBefore = sim.probabilities();

    const cp = sim.captureExecutionState(1);
    const sim2 = new DensityMatrixSimulator(undefined, undefined, { seed: 55, maxQubits: 10, memoryBudgetMB: 256 });
    sim2.restoreExecutionState(cp.checkpoint);
    assert.deepEqual(sim2.probabilities(), probsBefore);
});

// ---------------------------------------------------------------------------
// Memory budget enforcement
// ---------------------------------------------------------------------------
test("DensityMatrixSimulator: rejects qubit count exceeding memory budget", () => {
    const sim = new DensityMatrixSimulator(undefined, undefined, { maxQubits: 10, memoryBudgetMB: 1 });
    assert.throws(() => sim.initialize(10), /exceeds the memory budget/);
});

test("DensityMatrixSimulator: runIR rejects qubit count exceeding memory budget", async () => {
    const sim = new DensityMatrixSimulator(undefined, undefined, { maxQubits: 10, memoryBudgetMB: 1 });
    await assert.rejects(
        sim.runIR({ qubits: 10, operations: [{ opcode: "h", targets: [0] }] }),
        /exceeds the memory budget/
    );
});
