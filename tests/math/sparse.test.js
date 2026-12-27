"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { SparseStateVectorSimulator } = require("../../SparseStateVectorSimulator");
const { StateVectorSimulator } = require("../../StateVectorSimulator");
const { defaultEngineRegistry } = require("../../EngineRegistry");

const SQRT1_2 = 1 / Math.sqrt(2);

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Create a simulator configured for pure sparse behaviour (no automatic
 * sparse->dense fallback due to density). The default sparsityThreshold of
 * 0.25 would cause even trivial circuits (e.g. H on one qubit, density 1.0)
 * to fall back to dense, which nulls the sparse map. Fallback behaviour is
 * exercised separately in the dedicated fallback tests below.
 */
function createSparse(n, options = {}) {
    return new SparseStateVectorSimulator({
        maxQubits: Math.max(n, 4),
        sparsityThreshold: 1.0, // disable density-based fallback for sparse-unit tests
        maxSparseSize: 1 << 20,
        ...options,
    });
}

function probabilitiesFromCounts(counts, shots) {
    const probs = {};
    for (const [state, count] of Object.entries(counts)) {
        probs[state] = count / shots;
    }
    return probs;
}

/** Run the same circuit on a sparse sim and the state-vector sim; compare probabilities. */
function compareSparseVsStateVector(ops, n, shots = 1, seed = 42, tol = 1e-12) {
    const sparse = createSparse(n, { seed });
    const sv = new StateVectorSimulator({ seed, maxQubits: Math.max(n, 4) });
    sparse.initialize(n);
    sv.initialize(n);
    for (const op of ops) {
        sparse.apply(op);
        sv.apply(op);
    }
    const sparseProbs = sparse.probabilities();
    let maxDiff = 0;
    for (let b = 0; b < 1 << n; b++) {
        const key = b.toString(2).padStart(n, "0");
        const sp = sparseProbs[key] ?? 0;
        const svp = sv.real[b] ** 2 + sv.imaginary[b] ** 2;
        maxDiff = Math.max(maxDiff, Math.abs(sp - svp));
    }
    assert.ok(maxDiff < tol, `max diff ${maxDiff} >= ${tol}`);
    return { sparse, sv };
}

/** Sum of |alpha|^2 over the sparse map (normalization invariant). */
function normSquared(sim) {
    let sum = 0;
    for (const [, amp] of sim.sparseMap) {
        sum += amp.re * amp.re + amp.im * amp.im;
    }
    return sum;
}

// ---------------------------------------------------------------------------
// Initialization
// ---------------------------------------------------------------------------

test("SparseStateVectorSimulator: initializes to |0...0⟩ for 1 qubit", () => {
    const sim = createSparse(1);
    sim.initialize(1);
    assert.equal(sim.n, 1);
    assert.equal(sim.sparseMap.size, 1);
    assert.ok(sim.sparseMap.has(0));
    const amp = sim.sparseMap.get(0);
    assert.ok(Math.abs(amp.re - 1) < 1e-12);
    assert.ok(Math.abs(amp.im) < 1e-12);
    assert.ok(Math.abs(normSquared(sim) - 1) < 1e-12);
});

test("SparseStateVectorSimulator: initializes to |0...0⟩ for 5 qubits", () => {
    const sim = createSparse(5);
    sim.initialize(5);
    assert.equal(sim.n, 5);
    assert.equal(sim.sparseMap.size, 1);
    assert.ok(sim.sparseMap.has(0));
    assert.ok(Math.abs(normSquared(sim) - 1) < 1e-12);
});

test("SparseStateVectorSimulator: rejects qubit count out of range", () => {
    const sim = new SparseStateVectorSimulator({ maxQubits: 5 });
    assert.throws(() => sim.initialize(0), /supports 1–5/);
    assert.throws(() => sim.initialize(6), /supports 1–5/);
    assert.throws(() => sim.initialize(-1), /supports 1–5/);
    assert.throws(() => sim.initialize(1.5), /supports 1–5/);
});

test("SparseStateVectorSimulator: default initialization is exact (no pruning)", () => {
    const sim = new SparseStateVectorSimulator();
    sim.initialize(1);
    assert.equal(sim.pruningThreshold, null);
});

// ---------------------------------------------------------------------------
// Single-qubit Clifford gates
// ---------------------------------------------------------------------------

test("SparseStateVectorSimulator: H on |0⟩ gives |+⟩", () => {
    const sim = createSparse(1);
    sim.initialize(1);
    sim.apply({ opcode: "h", targets: [0] });
    const probs = sim.probabilities();
    assert.ok(Math.abs(probs["0"] - 0.5) < 1e-12, `P(0) = ${probs["0"]}`);
    assert.ok(Math.abs(probs["1"] - 0.5) < 1e-12, `P(1) = ${probs["1"]}`);
    assert.ok(Math.abs(normSquared(sim) - 1) < 1e-12);
});

test("SparseStateVectorSimulator: H on |+⟩ gives |0⟩ (H·H = I)", () => {
    const sim = createSparse(1);
    sim.initialize(1);
    sim.apply({ opcode: "h", targets: [0] });
    sim.apply({ opcode: "h", targets: [0] });
    const probs = sim.probabilities();
    assert.ok(Math.abs(probs["0"] - 1) < 1e-12, `P(0) = ${probs["0"]}`);
    assert.ok(Math.abs(probs["1"] ?? 0) < 1e-12, `P(1) = ${probs["1"] ?? 0}`);
});

test("SparseStateVectorSimulator: X on |0⟩ gives |1⟩", () => {
    const sim = createSparse(1);
    sim.initialize(1);
    sim.apply({ opcode: "x", targets: [0] });
    const probs = sim.probabilities();
    assert.ok(Math.abs(probs["0"] ?? 0) < 1e-12, `P(0) = ${probs["0"] ?? 0}`);
    assert.ok(Math.abs(probs["1"] - 1) < 1e-12, `P(1) = ${probs["1"]}`);
});

test("SparseStateVectorSimulator: X on |1⟩ gives |0⟩", () => {
    const sim = createSparse(1);
    sim.initialize(1);
    sim.apply({ opcode: "x", targets: [0] });
    sim.apply({ opcode: "x", targets: [0] });
    const probs = sim.probabilities();
    assert.ok(Math.abs(probs["0"] - 1) < 1e-12, `P(0) = ${probs["0"]}`);
    assert.ok(Math.abs(probs["1"] ?? 0) < 1e-12, `P(1) = ${probs["1"] ?? 0}`);
});

test("SparseStateVectorSimulator: Z on |+⟩ gives |-⟩ (relative phase flip)", () => {
    const sim = createSparse(1);
    sim.initialize(1);
    sim.apply({ opcode: "h", targets: [0] });
    sim.apply({ opcode: "z", targets: [0] });
    const probs = sim.probabilities();
    assert.ok(Math.abs(probs["0"] - 0.5) < 1e-12, `P(0) = ${probs["0"]}`);
    assert.ok(Math.abs(probs["1"] - 0.5) < 1e-12, `P(1) = ${probs["1"]}`);
    // |-⟩ = (|0⟩ - |1⟩)/√2: amp1 is real and negative
    const amps = sim.amplitudes();
    const amp1 = amps.find((a) => a.basis === "1");
    assert.ok(Math.abs(amp1.imag) < 1e-12, `amp1.imag = ${amp1.imag}`);
    assert.ok(Math.abs(amp1.real - (-SQRT1_2)) < 1e-12, `amp1.real = ${amp1.real}`);
});

test("SparseStateVectorSimulator: S on |+⟩ gives |+i⟩", () => {
    const sim = createSparse(1);
    sim.initialize(1);
    sim.apply({ opcode: "h", targets: [0] });
    sim.apply({ opcode: "s", targets: [0] });
    const probs = sim.probabilities();
    assert.ok(Math.abs(probs["0"] - 0.5) < 1e-12);
    assert.ok(Math.abs(probs["1"] - 0.5) < 1e-12);
    const amps = sim.amplitudes();
    const amp1 = amps.find((a) => a.basis === "1");
    assert.ok(Math.abs(amp1.real) < 1e-12, `amp1.real = ${amp1.real}`);
    assert.ok(Math.abs(amp1.imag - SQRT1_2) < 1e-12, `amp1.imag = ${amp1.imag}`);
});

test("SparseStateVectorSimulator: S† on |+⟩ gives |-i⟩", () => {
    const sim = createSparse(1);
    sim.initialize(1);
    sim.apply({ opcode: "h", targets: [0] });
    sim.apply({ opcode: "sdg", targets: [0] });
    const probs = sim.probabilities();
    assert.ok(Math.abs(probs["0"] - 0.5) < 1e-12);
    assert.ok(Math.abs(probs["1"] - 0.5) < 1e-12);
    const amps = sim.amplitudes();
    const amp1 = amps.find((a) => a.basis === "1");
    assert.ok(Math.abs(amp1.real) < 1e-12, `amp1.real = ${amp1.real}`);
    assert.ok(Math.abs(amp1.imag - (-SQRT1_2)) < 1e-12, `amp1.imag = ${amp1.imag}`);
});

test("SparseStateVectorSimulator: Y on |0⟩ gives i|1⟩", () => {
    const sim = createSparse(1);
    sim.initialize(1);
    sim.apply({ opcode: "y", targets: [0] });
    const probs = sim.probabilities();
    assert.ok(Math.abs(probs["0"] ?? 0) < 1e-12, `P(0) = ${probs["0"] ?? 0}`);
    assert.ok(Math.abs(probs["1"] - 1) < 1e-12, `P(1) = ${probs["1"]}`);
    const amps = sim.amplitudes();
    const amp1 = amps.find((a) => a.basis === "1");
    assert.ok(Math.abs(amp1.real) < 1e-12, `amp1.real = ${amp1.real}`);
    assert.ok(Math.abs(amp1.imag - 1) < 1e-12, `amp1.imag = ${amp1.imag}`);
});

// ---------------------------------------------------------------------------
// Two-qubit gates
// ---------------------------------------------------------------------------

test("SparseStateVectorSimulator: CNOT creates Bell state from |+0⟩", () => {
    const sim = createSparse(2);
    sim.initialize(2);
    sim.apply({ opcode: "h", targets: [0] });
    sim.apply({ opcode: "cx", controls: [0], targets: [1] });
    const probs = sim.probabilities();
    assert.ok(Math.abs(probs["00"] - 0.5) < 1e-12, `P(00) = ${probs["00"]}`);
    assert.ok(Math.abs(probs["11"] - 0.5) < 1e-12, `P(11) = ${probs["11"]}`);
    assert.ok(Math.abs(probs["01"] ?? 0) < 1e-12, `P(01) = ${probs["01"] ?? 0}`);
    assert.ok(Math.abs(probs["10"] ?? 0) < 1e-12, `P(10) = ${probs["10"] ?? 0}`);
});

test("SparseStateVectorSimulator: CZ on |++⟩", () => {
    const sim = createSparse(2);
    sim.initialize(2);
    sim.apply({ opcode: "h", targets: [0] });
    sim.apply({ opcode: "h", targets: [1] });
    sim.apply({ opcode: "cz", controls: [0], targets: [1] });
    const probs = sim.probabilities();
    for (const b of ["00", "01", "10", "11"]) {
        assert.ok(Math.abs(probs[b] - 0.25) < 1e-12, `P(${b}) = ${probs[b]}`);
    }
    // CZ flips the phase of |11⟩ only: amp11 = -0.5
    const amps = sim.amplitudes();
    const amp11 = amps.find((a) => a.basis === "11");
    assert.ok(Math.abs(amp11.real - (-0.5)) < 1e-12, `amp11.real = ${amp11.real}`);});

test("SparseStateVectorSimulator: SWAP exchanges qubits", () => {
    const sim = createSparse(2);
    sim.initialize(2);
    sim.apply({ opcode: "x", targets: [0] }); // q0=1, q1=0 -> basis "01"
    sim.apply({ opcode: "swap", targets: [0, 1] }); // -> q0=0, q1=1 -> basis "10"
    const probs = sim.probabilities();
    assert.ok(Math.abs(probs["10"] - 1) < 1e-12, `P(10) = ${probs["10"]}`);
    assert.ok(Math.abs(probs["01"] ?? 0) < 1e-12, `P(01) = ${probs["01"] ?? 0}`);
});

test("SparseStateVectorSimulator: Toffoli on |110⟩ gives |111⟩", () => {
    const sim = createSparse(3);
    sim.initialize(3);
    sim.apply({ opcode: "x", targets: [0] }); // q0=1
    sim.apply({ opcode: "x", targets: [1] }); // q0=1, q1=1, q2=0 -> index 3
    sim.apply({ opcode: "ccx", controls: [0, 1], targets: [2] }); // -> q2=1 -> index 7 ("111")
    const probs = sim.probabilities();
    assert.ok(Math.abs(probs["111"] - 1) < 1e-12, `P(111) = ${probs["111"]}`);
    assert.ok(Math.abs(probs["110"] ?? 0) < 1e-12, `P(110) = ${probs["110"] ?? 0}`);
});

// ---------------------------------------------------------------------------
// GHZ state
// ---------------------------------------------------------------------------

test("SparseStateVectorSimulator: GHZ state probabilities", () => {
    const sim = createSparse(3);
    sim.initialize(3);
    sim.apply({ opcode: "h", targets: [0] });
    sim.apply({ opcode: "cx", controls: [0], targets: [1] });
    sim.apply({ opcode: "cx", controls: [1], targets: [2] });
    const probs = sim.probabilities();
    assert.ok(Math.abs(probs["000"] - 0.5) < 1e-12, `P(000) = ${probs["000"]}`);
    assert.ok(Math.abs(probs["111"] - 0.5) < 1e-12, `P(111) = ${probs["111"]}`);
    for (const b of ["001", "010", "011", "100", "101", "110"]) {
        assert.ok(Math.abs(probs[b] ?? 0) < 1e-12, `P(${b}) = ${probs[b] ?? 0}`);
    }
    assert.equal(sim.sparseMap.size, 2);
});

// ---------------------------------------------------------------------------
// Measurement
// ---------------------------------------------------------------------------

test("SparseStateVectorSimulator: deterministic measurement of |0⟩ gives 0", () => {
    const sim = createSparse(1, { seed: 42 });
    sim.initialize(1);
    assert.equal(sim.measureNow(0), 0);
});

test("SparseStateVectorSimulator: deterministic measurement of |1⟩ gives 1", () => {
    const sim = createSparse(1, { seed: 42 });
    sim.initialize(1);
    sim.apply({ opcode: "x", targets: [0] });
    assert.equal(sim.measureNow(0), 1);
});

test("SparseStateVectorSimulator: Bell state measurements are correlated", () => {
    const sim = createSparse(2, { seed: 42 });
    sim.initialize(2);
    sim.apply({ opcode: "h", targets: [0] });
    sim.apply({ opcode: "cx", controls: [0], targets: [1] });
    const m0 = sim.measureNow(0);
    const m1 = sim.measureNow(1);
    assert.equal(m0, m1, `Bell state measurements should be correlated, got ${m0} and ${m1}`);
});

test("SparseStateVectorSimulator: GHZ state measurements are correlated", () => {
    const sim = createSparse(3, { seed: 42 });
    sim.initialize(3);
    sim.apply({ opcode: "h", targets: [0] });
    sim.apply({ opcode: "cx", controls: [0], targets: [1] });
    sim.apply({ opcode: "cx", controls: [1], targets: [2] });
    const m0 = sim.measureNow(0);
    const m1 = sim.measureNow(1);
    const m2 = sim.measureNow(2);
    assert.ok(m0 === m1 && m1 === m2, `GHZ measurements should be correlated, got ${m0},${m1},${m2}`);
});

test("SparseStateVectorSimulator: seeded measurement reproducibility", () => {
    const makeSim = () => {
        const sim = createSparse(1, { seed: 12345 });
        sim.initialize(1);
        sim.apply({ opcode: "h", targets: [0] });
        return sim.measureNow(0);
    };
    assert.equal(makeSim(), makeSim());
});

test("SparseStateVectorSimulator: measurement collapses and renormalizes", () => {
    const sim = createSparse(2, { seed: 42 });
    sim.initialize(2);
    sim.apply({ opcode: "h", targets: [0] });
    sim.apply({ opcode: "cx", controls: [0], targets: [1] }); // Bell
    const m0 = sim.measureNow(0); // collapses q0
    const probs = sim.probabilities();
    // q0 is the LSB (last char of the MSB-first basis string).
    let p = 0;
    for (const [key, val] of Object.entries(probs)) {
        if (Number(key[key.length - 1]) === m0) {
            p += val;
        }
    }
    assert.ok(Math.abs(p - 1) < 1e-12, `P(q0=${m0}) = ${p}`);
});

// ---------------------------------------------------------------------------
// Reset (measure-and-correct)
// ---------------------------------------------------------------------------

test("SparseStateVectorSimulator: reset |1⟩ to |0⟩", () => {
    const sim = createSparse(1, { seed: 42 });
    sim.initialize(1);
    sim.apply({ opcode: "x", targets: [0] }); // |1⟩
    sim.apply({ opcode: "reset", targets: [0] }); // reset to |0⟩
    const probs = sim.probabilities();
    assert.ok(Math.abs(probs["0"] - 1) < 1e-12, `P(0) = ${probs["0"]}`);
    assert.ok(Math.abs(probs["1"] ?? 0) < 1e-12, `P(1) = ${probs["1"] ?? 0}`);
});

test("SparseStateVectorSimulator: reset entangled qubit disentangles Bell state", () => {
    const sim = createSparse(2, { seed: 42 });
    sim.initialize(2);
    sim.apply({ opcode: "h", targets: [0] });
    sim.apply({ opcode: "cx", controls: [0], targets: [1] }); // Bell state
    sim.apply({ opcode: "reset", targets: [0] }); // reset q0 to |0⟩
    const probs = sim.probabilities();
    // After resetting q0: q0 is always |0⟩
    const pQ0Zero = (probs["00"] ?? 0) + (probs["10"] ?? 0);
    assert.ok(Math.abs(pQ0Zero - 1) < 1e-12, `P(q0=0) = ${pQ0Zero}`);
    const pQ0One = (probs["01"] ?? 0) + (probs["11"] ?? 0);
    assert.ok(Math.abs(pQ0One) < 1e-12, `P(q0=1) = ${pQ0One}`);
    // The remaining non-q0 qubit is in a definite classical state (|0⟩ or |1⟩)
    const nonzero = Object.values(probs).filter((p) => p > 1e-12).length;
    assert.equal(nonzero, 1, `Expected exactly one non-zero probability after reset, got ${nonzero}`);
});

test("SparseStateVectorSimulator: multiple resets on entangled qubits", () => {
    const sim = createSparse(3, { seed: 7 });
    sim.initialize(3);
    sim.apply({ opcode: "h", targets: [0] });
    sim.apply({ opcode: "cx", controls: [0], targets: [1] });
    sim.apply({ opcode: "cx", controls: [1], targets: [2] }); // GHZ
    sim.apply({ opcode: "reset", targets: [0] }); // reset q0 -> |0⟩
    sim.apply({ opcode: "reset", targets: [1] }); // reset q1 -> |0⟩
    const probs = sim.probabilities();
    // Basis string is MSB-first: key = q2 q1 q0, so q0 is the last char (key[2]),
    // q1 is the middle char (key[1]).
    const pQ0Zero = (probs["000"] ?? 0) + (probs["010"] ?? 0) + (probs["100"] ?? 0) + (probs["110"] ?? 0);
    const pQ1Zero = (probs["000"] ?? 0) + (probs["001"] ?? 0) + (probs["100"] ?? 0) + (probs["101"] ?? 0);
    assert.ok(Math.abs(pQ0Zero - 1) < 1e-12, `P(q0=0) = ${pQ0Zero}`);
    assert.ok(Math.abs(pQ1Zero - 1) < 1e-12, `P(q1=0) = ${pQ1Zero}`);
});

// ---------------------------------------------------------------------------
// Non-Clifford gates
// ---------------------------------------------------------------------------

test("SparseStateVectorSimulator: T gate on |0⟩ gives |0⟩ (phase only)", () => {
    const sim = createSparse(1);
    sim.initialize(1);
    sim.apply({ opcode: "t", targets: [0] });
    const probs = sim.probabilities();
    assert.ok(Math.abs(probs["0"] - 1) < 1e-12, `P(0) = ${probs["0"]}`);
    assert.ok(Math.abs(probs["1"] ?? 0) < 1e-12, `P(1) = ${probs["1"] ?? 0}`);
});

test("SparseStateVectorSimulator: T gate on |+⟩ adds e^{iπ/4} phase to |1⟩", () => {
    const sim = createSparse(1);
    sim.initialize(1);
    sim.apply({ opcode: "h", targets: [0] });
    sim.apply({ opcode: "t", targets: [0] });
    const amps = sim.amplitudes();
    const amp1 = amps.find((a) => a.basis === "1");
    assert.ok(Math.abs(amp1.magnitude - SQRT1_2) < 1e-12, `magnitude = ${amp1.magnitude}`);
    assert.ok(Math.abs(amp1.phase - Math.PI / 4) < 1e-12, `phase = ${amp1.phase}`);
});

test("SparseStateVectorSimulator: TDG gate on |+⟩ adds e^{-iπ/4} phase to |1⟩", () => {
    const sim = createSparse(1);
    sim.initialize(1);
    sim.apply({ opcode: "h", targets: [0] });
    sim.apply({ opcode: "tdg", targets: [0] });
    const amps = sim.amplitudes();
    const amp1 = amps.find((a) => a.basis === "1");
    assert.ok(Math.abs(amp1.magnitude - SQRT1_2) < 1e-12);
    assert.ok(Math.abs(amp1.phase - (-Math.PI / 4)) < 1e-12, `phase = ${amp1.phase}`);
});

test("SparseStateVectorSimulator: RX gate on |0⟩ with θ=π/2", () => {
    const sim = createSparse(1);
    sim.initialize(1);
    sim.apply({ opcode: "rx", targets: [0], params: [Math.PI / 2] });
    const probs = sim.probabilities();
    assert.ok(Math.abs(probs["0"] - 0.5) < 1e-10, `P(0) = ${probs["0"]}`);
    assert.ok(Math.abs(probs["1"] - 0.5) < 1e-10, `P(1) = ${probs["1"]}`);
});

test("SparseStateVectorSimulator: RY gate on |0⟩ with θ=π/2", () => {
    const sim = createSparse(1);
    sim.initialize(1);
    sim.apply({ opcode: "ry", targets: [0], params: [Math.PI / 2] });
    const probs = sim.probabilities();
    assert.ok(Math.abs(probs["0"] - 0.5) < 1e-10, `P(0) = ${probs["0"]}`);
    assert.ok(Math.abs(probs["1"] - 0.5) < 1e-10, `P(1) = ${probs["1"]}`);
});

test("SparseStateVectorSimulator: RZ gate on |+⟩ with θ=π/2 (phase only)", () => {
    const sim = createSparse(1);
    sim.initialize(1);
    sim.apply({ opcode: "h", targets: [0] });
    sim.apply({ opcode: "rz", targets: [0], params: [Math.PI / 2] });
    const probs = sim.probabilities();
    assert.ok(Math.abs(probs["0"] - 0.5) < 1e-10);
    assert.ok(Math.abs(probs["1"] - 0.5) < 1e-10);
});

test("SparseStateVectorSimulator: U1 gate on |+⟩ with λ=π/2 (phase only)", () => {
    const sim = createSparse(1);
    sim.initialize(1);
    sim.apply({ opcode: "h", targets: [0] });
    sim.apply({ opcode: "u1", targets: [0], params: [Math.PI / 2] });
    const probs = sim.probabilities();
    assert.ok(Math.abs(probs["0"] - 0.5) < 1e-10);
    assert.ok(Math.abs(probs["1"] - 0.5) < 1e-10);
});

test("SparseStateVectorSimulator: U3 gate on |0⟩", () => {
    const sim = createSparse(1);
    sim.initialize(1);
    sim.apply({ opcode: "u3", targets: [0], params: [Math.PI / 2, 0, 0] });
    const probs = sim.probabilities();
    assert.ok(Math.abs(probs["0"] - 0.5) < 1e-10, `P(0) = ${probs["0"]}`);
    assert.ok(Math.abs(probs["1"] - 0.5) < 1e-10, `P(1) = ${probs["1"]}`);
});

// ---------------------------------------------------------------------------
// Non-Clifford circuit (T + H interleaved)
// ---------------------------------------------------------------------------

test("SparseStateVectorSimulator: non-Clifford circuit preserves normalization", () => {
    const sim = createSparse(2);
    sim.initialize(2);
    sim.apply({ opcode: "h", targets: [0] });
    sim.apply({ opcode: "t", targets: [0] });
    sim.apply({ opcode: "cx", controls: [0], targets: [1] });
    sim.apply({ opcode: "rx", targets: [1], params: [0.7] });
    sim.apply({ opcode: "u3", targets: [0], params: [0.3, 0.2, 0.4] });
    const probs = sim.probabilities();
    const sum = Object.values(probs).reduce((a, b) => a + b, 0);
    assert.ok(Math.abs(sum - 1) < 1e-10, `Sum of probabilities = ${sum}`);
});

// ---------------------------------------------------------------------------
// supportsGate
// ---------------------------------------------------------------------------

test("SparseStateVectorSimulator: supportsGate returns correct booleans", () => {
    const sim = createSparse(2);
    const allOpcodes = [
        "h", "x", "y", "z", "s", "sdg", "t", "tdg",
        "rx", "ry", "rz", "u1", "u3",
        "cx", "cz", "ccx", "swap",
        "measure", "reset",
    ];
    for (const op of allOpcodes) {
        assert.ok(sim.supportsGate(op), `${op} should be supported`);
    }
    assert.ok(!sim.supportsGate("foo"), "foo should not be supported");
    assert.ok(!sim.supportsGate("rxx"), "rxx should not be supported");
});

// ---------------------------------------------------------------------------
// getLimits and estimateMemoryMB
// ---------------------------------------------------------------------------

test("SparseStateVectorSimulator: getLimits returns correct structure", () => {
    const sim = new SparseStateVectorSimulator();
    const limits = sim.getLimits();
    assert.equal(limits.engineType, "sparse-state-vector");
    assert.equal(limits.maxQubits, 28);
    assert.ok(limits.maxOperations > 0);
    assert.ok(limits.maxShots > 0);
    assert.ok(limits.memoryBudgetMB > 0);
});

test("SparseStateVectorSimulator: estimateMemoryMB returns correct structure", () => {
    const sim = new SparseStateVectorSimulator();
    const est = sim.estimateMemoryMB(10);
    assert.equal(est.qubits, 10);
    assert.equal(est.size, 1 << 10);
    assert.ok(est.denseMB > 0);
    assert.ok(est.checkpointMB > 0);
    assert.ok(est.peakMB > 0);
    assert.ok(typeof est.note === "string");
    assert.ok(est.peakMB > est.denseMB);
});

test("SparseStateVectorSimulator: estimateMemoryMB rejects invalid qubit counts", () => {
    const sim = new SparseStateVectorSimulator();
    assert.throws(() => sim.estimateMemoryMB(0), /positive integer/);
    assert.throws(() => sim.estimateMemoryMB(-1), /positive integer/);
    assert.throws(() => sim.estimateMemoryMB(1.5), /positive integer/);
    assert.throws(() => sim.estimateMemoryMB(31), /integer overflow/);
});

// ---------------------------------------------------------------------------
// runIR equivalence tests (sparse vs state-vector as independent reference)
// ---------------------------------------------------------------------------

test("SparseStateVectorSimulator.runIR: Bell state via runIR", async () => {
    const sim = createSparse(2, { seed: 42 });
    const result = await sim.runIR({
        qubits: 2,
        operations: [
            { opcode: "h", targets: [0] },
            { opcode: "cx", targets: [1], controls: [0] },
        ],
    }, 1000);
    assert.ok(Math.abs(result.probabilities["00"] - 0.5) < 1e-6);
    assert.ok(Math.abs(result.probabilities["11"] - 0.5) < 1e-6);
    assert.ok(Math.abs(result.probabilities["01"] ?? 0) < 1e-6);
    assert.ok(Math.abs(result.probabilities["10"] ?? 0) < 1e-6);
    const total = Object.values(result.counts).reduce((a, b) => a + b, 0);
    assert.equal(total, 1000);
});

test("SparseStateVectorSimulator.runIR: GHZ state via runIR", async () => {
    const sim = createSparse(3, { seed: 42 });
    const result = await sim.runIR({
        qubits: 3,
        operations: [
            { opcode: "h", targets: [0] },
            { opcode: "cx", targets: [1], controls: [0] },
            { opcode: "cx", targets: [2], controls: [1] },
        ],
    }, 1000);
    assert.ok(Math.abs(result.probabilities["000"] - 0.5) < 1e-6);
    assert.ok(Math.abs(result.probabilities["111"] - 0.5) < 1e-6);
    const total = Object.values(result.counts).reduce((a, b) => a + b, 0);
    assert.equal(total, 1000);
});

test("SparseStateVectorSimulator.runIR: matches state-vector for H|0⟩", () => {
    compareSparseVsStateVector([{ opcode: "h", targets: [0] }], 1);
});

test("SparseStateVectorSimulator.runIR: matches state-vector for Bell state", () => {
    compareSparseVsStateVector(
        [
            { opcode: "h", targets: [0] },
            { opcode: "cx", targets: [1], controls: [0] },
        ],
        2
    );
});

test("SparseStateVectorSimulator.runIR: matches state-vector for GHZ state", () => {
    compareSparseVsStateVector(
        [
            { opcode: "h", targets: [0] },
            { opcode: "cx", targets: [1], controls: [0] },
            { opcode: "cx", targets: [2], controls: [1] },
        ],
        3
    );
});

test("SparseStateVectorSimulator.runIR: matches state-vector for random Clifford circuit (4 qubits)", () => {
    compareSparseVsStateVector(
        [
            { opcode: "h", targets: [0] },
            { opcode: "h", targets: [1] },
            { opcode: "cx", targets: [1], controls: [0] },
            { opcode: "s", targets: [2] },
            { opcode: "cz", targets: [2], controls: [1] },
            { opcode: "h", targets: [3] },
        ],
        4
    );
});

test("SparseStateVectorSimulator.runIR: matches state-vector for random non-Clifford circuit (4 qubits)", () => {
    compareSparseVsStateVector(
        [
            { opcode: "h", targets: [0] },
            { opcode: "t", targets: [1] },
            { opcode: "cx", targets: [1], controls: [0] },
            { opcode: "rx", targets: [2], params: [0.7] },
            { opcode: "u3", targets: [3], params: [0.3, 0.2, 0.4] },
            { opcode: "cz", targets: [2], controls: [1] },
        ],
        4
    );
});

// ---------------------------------------------------------------------------
// Probabilities sum to 1 / normalization
// ---------------------------------------------------------------------------

test("SparseStateVectorSimulator: probabilities sum to 1 for Bell state", () => {
    const sim = createSparse(2);
    sim.initialize(2);
    sim.apply({ opcode: "h", targets: [0] });
    sim.apply({ opcode: "cx", controls: [0], targets: [1] });
    const probs = sim.probabilities();
    const sum = Object.values(probs).reduce((a, b) => a + b, 0);
    assert.ok(Math.abs(sum - 1) < 1e-12, `Sum of probabilities = ${sum}`);
});

test("SparseStateVectorSimulator: normalization preserved after long gate sequence", () => {
    const sim = createSparse(4);
    sim.initialize(4);
    const ops = [
        { opcode: "h", targets: [0] },
        { opcode: "cx", controls: [0], targets: [1] },
        { opcode: "s", targets: [2] },
        { opcode: "cz", controls: [1], targets: [2] },
        { opcode: "h", targets: [3] },
        { opcode: "t", targets: [0] },
        { opcode: "rx", targets: [1], params: [0.4] },
        { opcode: "u1", targets: [2], params: [0.9] },
    ];
    for (const op of ops) sim.apply(op);
    assert.ok(Math.abs(normSquared(sim) - 1) < 1e-10, `||alpha||^2 = ${normSquared(sim)}`);
    const probs = sim.probabilities();
    const sum = Object.values(probs).reduce((a, b) => a + b, 0);
    assert.ok(Math.abs(sum - 1) < 1e-10, `Sum of probabilities = ${sum}`);
});

// ---------------------------------------------------------------------------
// Seeded reproducibility
// ---------------------------------------------------------------------------

test("SparseStateVectorSimulator: same seed gives identical results", async () => {
    const circuit = {
        qubits: 2,
        operations: [
            { opcode: "h", targets: [0] },
            { opcode: "cx", targets: [1], controls: [0] },
        ],
    };
    const r1 = await new SparseStateVectorSimulator({ seed: 42 }).runIR(circuit, 100);
    const r2 = await new SparseStateVectorSimulator({ seed: 42 }).runIR(circuit, 100);
    assert.deepStrictEqual(r1.counts, r2.counts);
    assert.deepStrictEqual(r1.probabilities, r2.probabilities);
});

test("SparseStateVectorSimulator: setSeed(null) uses Math.random (non-deterministic)", () => {
    const sim = createSparse(1, { seed: 42 });
    sim.initialize(1);
    sim.apply({ opcode: "h", targets: [0] });
    sim.setSeed(null);
    // Should not throw; uses Math.random
    const o = sim.measureNow(0);
    assert.ok(o === 0 || o === 1);
});

// ---------------------------------------------------------------------------
// stateVector() and amplitudes() limits
// ---------------------------------------------------------------------------

test("SparseStateVectorSimulator: stateVector() works for small n", () => {
    const sim = createSparse(2);
    sim.initialize(2);
    sim.apply({ opcode: "h", targets: [0] });
    sim.apply({ opcode: "cx", controls: [0], targets: [1] });
    const sv = sim.stateVector();
    assert.ok(Array.isArray(sv));
    assert.ok(sv.length > 0);
});

test("SparseStateVectorSimulator: stateVector() throws for too many non-zeros", () => {
    const sim = createSparse(4, { maxQubits: 20, maxResultAmplitudes: 3 });
    sim.initialize(4);
    for (let q = 0; q < 4; q++) sim.apply({ opcode: "h", targets: [q] });
    // 16 non-zeros > 3 max → should throw
    assert.throws(() => sim.stateVector(), /not supported/);
});

test("SparseStateVectorSimulator: amplitudes() throws for too many non-zeros", () => {
    const sim = createSparse(4, { maxQubits: 20, maxResultAmplitudes: 3 });
    sim.initialize(4);
    for (let q = 0; q < 4; q++) sim.apply({ opcode: "h", targets: [q] });
    assert.throws(() => sim.amplitudes(), /not supported/);
});

// ---------------------------------------------------------------------------
// Invalid inputs
// ---------------------------------------------------------------------------

test("SparseStateVectorSimulator: invalid qubit index", () => {
    const sim = createSparse(2);
    sim.initialize(2);
    assert.throws(() => sim.apply({ opcode: "x", targets: [2] }), /Invalid qubit index/);
    assert.throws(() => sim.apply({ opcode: "x", targets: [-1] }), /Invalid qubit index/);
    assert.throws(() => sim.apply({ opcode: "h", targets: [1.5] }), /Invalid qubit index/);
});

test("SparseStateVectorSimulator: unsupported operation rejected", () => {
    const sim = createSparse(2);
    sim.initialize(2);
    assert.throws(() => sim.apply({ opcode: "foo", targets: [0] }), /does not support gate/);
});

test("SparseStateVectorSimulator: CCX requires distinct qubits", () => {
    const sim = createSparse(2);
    sim.initialize(2);
    assert.throws(() => sim.apply({ opcode: "ccx", controls: [0, 0], targets: [0] }), /distinct/);
});

test("SparseStateVectorSimulator: SWAP requires distinct qubits", () => {
    const sim = createSparse(2);
    sim.initialize(2);
    assert.throws(() => sim.apply({ opcode: "swap", targets: [0, 0] }), /differ/);
});

test("SparseStateVectorSimulator: too many operations", async () => {
    const sim = new SparseStateVectorSimulator({ maxOperations: 2 });
    await assert.rejects(
        sim.runIR({
            qubits: 1,
            operations: [
                { opcode: "h", targets: [0] },
                { opcode: "h", targets: [0] },
                { opcode: "h", targets: [0] },
            ],
        }, 1),
        /exceeds the maximum allowed limit/
    );
});

test("SparseStateVectorSimulator: invalid shots", async () => {
    const sim = new SparseStateVectorSimulator();
    await assert.rejects(
        sim.runIR({ qubits: 1, operations: [{ opcode: "h", targets: [0] }] }, 0),
        /Invalid shots count/
    );
    await assert.rejects(
        sim.runIR({ qubits: 1, operations: [{ opcode: "h", targets: [0] }] }, -1),
        /Invalid shots count/
    );
});

// ---------------------------------------------------------------------------
// Sparse-specific: sparseInfo, density, exact-zero removal
// ---------------------------------------------------------------------------

test("SparseStateVectorSimulator: sparseInfo fields present and accurate", async () => {
    const sim = createSparse(3);
    // H(0)·CX(0→1) on 3 qubits: density = 2/8 = 0.25, not > sparsityThreshold(1.0), stays sparse
    sim.initialize(3);
    sim.apply({ opcode: "h", targets: [0] });
    sim.apply({ opcode: "cx", controls: [0], targets: [1] });
    const result = await sim.runIR({
        qubits: 3,
        operations: [
            { opcode: "h", targets: [0] },
            { opcode: "cx", controls: [0], targets: [1] },
        ],
    }, 1);
    assert.equal(result.sparseInfo.engine, "sparse");
    assert.equal(result.sparseInfo.fellBackToDense, false);
    assert.equal(result.sparseInfo.totalSize, 1 << 3);
    assert.equal(result.sparseInfo.nonZeroCount, 2);
    assert.ok(Math.abs(result.sparseInfo.density - (2 / 8)) < 1e-12);
    assert.equal(result.sparseInfo.pruningThreshold, null);
    assert.equal(result.sparseInfo.discardedProbability, null);
});

test("SparseStateVectorSimulator: exact-zero removal after H·H = I", () => {
    const sim = createSparse(1);
    sim.initialize(1);
    sim.apply({ opcode: "h", targets: [0] }); // |+⟩: 2 non-zeros
    assert.equal(sim.sparseMap.size, 2);
    sim.apply({ opcode: "h", targets: [0] }); // back to |0⟩: 1 non-zero
    assert.equal(sim.sparseMap.size, 1);
    assert.ok(sim.sparseMap.has(0));
    assert.ok(!sim.sparseMap.has(1));
});

test("SparseStateVectorSimulator: default mode keeps tiny (non-zero) amplitudes - no silent pruning", () => {
    const sim = createSparse(1); // exact mode: pruningThreshold === null
    sim.initialize(1);
    // rx with tiny angle creates a tiny but non-zero amplitude on |1⟩
    sim.apply({ opcode: "rx", targets: [0], params: [1e-8] });
    const amps = sim.amplitudes();
    assert.ok(amps.some((a) => a.basis === "1"), "tiny amplitude should be kept in exact mode");
    assert.equal(sim.pruningThreshold, null);
});

// ---------------------------------------------------------------------------
// Approximate pruning (opt-in) and cumulative accounting
// ---------------------------------------------------------------------------

test("SparseStateVectorSimulator: pruningThreshold removes small amplitudes", () => {
    // sparsityThreshold: 1.0 so pruning to a single amplitude (density 0.5)
    // does not also trigger sparse->dense fallback during this test.
    const sim = createSparse(2, { pruningThreshold: 0.1, sparsityThreshold: 1.0 });
    sim.initialize(2);
    sim.apply({ opcode: "h", targets: [0] });
    sim.apply({ opcode: "cx", controls: [0], targets: [1] });
    // Bell state: 2 non-zeros at prob 0.5 each, both > 0.1^2=0.01, so both kept
    const probs = sim.probabilities();
    assert.ok(Math.abs(probs["00"] - 0.5) < 1e-12);
    assert.ok(Math.abs(probs["11"] - 0.5) < 1e-12);
    assert.equal(sim.pruningThreshold, 0.1);
    assert.equal(sim.discardedProbability, 0);
});

test("SparseStateVectorSimulator: pruning discards tiny amplitudes and reports discardedProbability", () => {
    const sim = createSparse(1, { pruningThreshold: 0.1, sparsityThreshold: 1.0 });
    sim.initialize(1);
    // rx(0.1)|0⟩ ≈ cos(0.05)|0⟩ - i sin(0.05)|1⟩ ; |amp1|^2 ≈ 0.0025 < 0.01 -> pruned
    sim.apply({ opcode: "rx", targets: [0], params: [0.1] });
    const probs = sim.probabilities();
    assert.ok(Math.abs(probs["0"] - 1) < 1e-6, `P(0) = ${probs["0"]}`);
    assert.ok(Math.abs(probs["1"] ?? 0) < 1e-6, `P(1) = ${probs["1"] ?? 0}`);
    assert.ok(sim.discardedProbability > 0, `discardedProbability = ${sim.discardedProbability}`);
    assert.ok(Math.abs(sim.discardedProbability - 0.0025) < 1e-4, `discardedProbability ≈ 0.0025, got ${sim.discardedProbability}`);
});

test("SparseStateVectorSimulator: discardedProbability is cumulative across stages", () => {
    const sim = createSparse(1, { pruningThreshold: 0.1, sparsityThreshold: 1.0 });
    sim.initialize(1);
    const pSingle = Math.sin(0.05) ** 2; // ≈ 0.0025
    // First rx: prune |1⟩ amplitude, discarded += pSingle
    sim.apply({ opcode: "rx", targets: [0], params: [0.1] });
    const afterFirst = sim.discardedProbability;
    assert.ok(Math.abs(afterFirst - pSingle) < 1e-6, `afterFirst = ${afterFirst}, expected ≈ ${pSingle}`);
    // State renormalized to |0⟩. Second rx: prune |1⟩ again, discarded += pSingle (cumulative)
    sim.apply({ opcode: "rx", targets: [0], params: [0.1] });
    const afterSecond = sim.discardedProbability;
    assert.ok(Math.abs(afterSecond - 2 * pSingle) < 1e-6, `afterSecond = ${afterSecond}, expected ≈ ${2 * pSingle}`);
    assert.ok(afterSecond > afterFirst, "discardedProbability must grow (cumulative)");
});

test("SparseStateVectorSimulator: exact mode reports null discardedProbability", async () => {
    const sim = createSparse(1); // default exact mode
    sim.initialize(1);
    sim.apply({ opcode: "h", targets: [0] });
    assert.equal(sim.pruningThreshold, null);
    const result = await sim.runIR({ qubits: 1, operations: [{ opcode: "h", targets: [0] }] }, 1);
    assert.equal(result.sparseInfo.pruningThreshold, null);
    assert.equal(result.sparseInfo.discardedProbability, null);
});

// ---------------------------------------------------------------------------
// Large sparse circuit smoke test
// ---------------------------------------------------------------------------

test("SparseStateVectorSimulator: 20-qubit sparse circuit executes (O(k) memory)", () => {
    const sim = createSparse(20, { maxQubits: 25 });
    sim.initialize(20);
    // Apply H to only 5 qubits -> sparse state with 2^5 = 32 non-zeros
    for (let q = 0; q < 5; q++) {
        sim.apply({ opcode: "h", targets: [q] });
    }
    const probs = sim.probabilities();
    const nonzeroCount = Object.values(probs).filter((p) => p > 1e-12).length;
    assert.equal(nonzeroCount, 32, `Expected 32 non-zero probabilities, got ${nonzeroCount}`);
    const sum = Object.values(probs).reduce((a, b) => a + b, 0);
    assert.ok(Math.abs(sum - 1) < 1e-12, `Sum = ${sum}`);
    // density = nonZeroCount / 2^n (computed from the sparse map, not sim.sparseInfo which is runIR-only)
    assert.ok(Math.abs(sim.sparseMap.size / (1 << 20) - (32 / (1 << 20))) < 1e-15);
});

// ---------------------------------------------------------------------------
// Dense fallback: success path
// ---------------------------------------------------------------------------

test("SparseStateVectorSimulator: dense fallback succeeds when memory allows", async () => {
    // Default sparsityThreshold (0.25): H on all 3 qubits -> density 1 -> fallback.
    const sim = new SparseStateVectorSimulator({ maxQubits: 5, memoryBudgetMB: 1024 });
    const result = await sim.runIR({
        qubits: 3,
        operations: [
            { opcode: "h", targets: [0] },
            { opcode: "h", targets: [1] },
            { opcode: "h", targets: [2] },
        ],
    }, 100);
    assert.equal(sim.fellBackToDense, true);
    assert.equal(result.sparseInfo.engine, "dense");
    assert.equal(result.sparseInfo.fellBackToDense, true);
    // Result should be uniform over all 8 basis states
    for (let b = 0; b < 8; b++) {
        const key = b.toString(2).padStart(3, "0");
        assert.ok(Math.abs(result.probabilities[key] - 0.125) < 1e-6, `P(${key}) = ${result.probabilities[key]}`);
    }
    const total = Object.values(result.counts).reduce((a, b) => a + b, 0);
    assert.equal(total, 100);
});

test("SparseStateVectorSimulator: dense fallback preserves the quantum state", async () => {
    const sv = new StateVectorSimulator({ maxQubits: 4, memoryBudgetMB: 1024 });
    sv.initialize(3);
    sv.apply({ opcode: "h", targets: [0] });
    sv.apply({ opcode: "cx", targets: [1], controls: [0] });
    sv.apply({ opcode: "h", targets: [2] });

    const sparse2 = new SparseStateVectorSimulator({ maxQubits: 4, memoryBudgetMB: 1024 });
    sparse2.initialize(3);
    sparse2.apply({ opcode: "h", targets: [0] });
    sparse2.apply({ opcode: "cx", targets: [1], controls: [0] });
    sparse2.apply({ opcode: "h", targets: [2] }); // density becomes 1 -> fallback
    assert.equal(sparse2.fellBackToDense, true);

    let maxDiff = 0;
    for (let b = 0; b < 8; b++) {
        const sp = sparse2.probabilities()[b.toString(2).padStart(3, "0")] ?? 0;
        const svp = sv.real[b] ** 2 + sv.imaginary[b] ** 2;
        maxDiff = Math.max(maxDiff, Math.abs(sp - svp));
    }
    assert.ok(maxDiff < 1e-12, `max diff after fallback = ${maxDiff}`);
});

// ---------------------------------------------------------------------------
// Dense fallback: memory-budget rejection path
// ---------------------------------------------------------------------------

test("SparseStateVectorSimulator: dense fallback rejected when memory budget insufficient", async () => {
    // n = 16: initialize peak ≈ 2.0 MB (passes budget 2.5), but sparse->dense
    // conversion needs ≈ 3.0 MB (state + checkpoint + temp) > 2.5 MB -> must throw.
    const sim = new SparseStateVectorSimulator({ maxQubits: 20, memoryBudgetMB: 2.5 });
    sim.initialize(16);
    await assert.rejects(
        sim.runIR({
            qubits: 16,
            operations: Array.from({ length: 16 }, (_, q) => ({ opcode: "h", targets: [q] })),
        }, 1),
        /Sparse-to-dense fallback requires approximately.*exceeds the memory budget of 2.5 MB/
    );
    // The sparse state must not be partially converted to dense or lost.
    // (Fifteen H gates executed before the fallback decision threw, so the map
    // holds their result; the key invariant is that dense was NOT adopted.)
    assert.equal(sim.fellBackToDense, false);
    assert.ok(sim.sparseMap !== null, "sparse map must still exist after rejected fallback");
    assert.ok(sim.sparseMap.size > 0, "amplitudes must not be silently lost after rejected fallback");
});

// ---------------------------------------------------------------------------
// Checkpoint / restore
// ---------------------------------------------------------------------------

test("SparseStateVectorSimulator: checkpoint/restore preserves state", () => {
    const sim = createSparse(2, { seed: 42 });
    sim.initialize(2);
    sim.apply({ opcode: "h", targets: [0] });
    sim.apply({ opcode: "cx", controls: [0], targets: [1] });
    const probsBefore = sim.probabilities();

    const { checkpoint } = sim.captureExecutionState(1);

    sim.apply({ opcode: "x", targets: [0] }); // mutate (flips |00> <-> |10>)
    const probsMutated = sim.probabilities();
    assert.notEqual(probsMutated["00"], probsBefore["00"]);

    sim.restoreExecutionState(checkpoint);
    const probsAfter = sim.probabilities();
    for (const b of ["00", "01", "10", "11"]) {
        assert.ok(
            Math.abs((probsBefore[b] ?? 0) - (probsAfter[b] ?? 0)) < 1e-12,
            `P(${b}): before=${probsBefore[b] ?? 0}, after=${probsAfter[b] ?? 0}`
        );
    }
});

test("SparseStateVectorSimulator: restore matches step-by-step re-execution", () => {
    const simA = createSparse(2, { seed: 9 });
    simA.initialize(2);
    simA.apply({ opcode: "h", targets: [0] });
    simA.apply({ opcode: "cx", controls: [0], targets: [1] });
    const { checkpoint } = simA.captureExecutionState(1);
    simA.apply({ opcode: "s", targets: [1] });

    const simB = createSparse(2, { seed: 9 });
    simB.restoreExecutionState(checkpoint);
    simB.apply({ opcode: "s", targets: [1] });

    assert.deepStrictEqual(simB.probabilities(), simA.probabilities());
    assert.equal(simB.sparseMap.size, simA.sparseMap.size);
});

test("SparseStateVectorSimulator: checkpoint is an independent copy", () => {
    const sim = createSparse(1, { seed: 42 });
    sim.initialize(1);
    sim.apply({ opcode: "h", targets: [0] });
    const { checkpoint } = sim.captureExecutionState(1);
    sim.apply({ opcode: "x", targets: [0] });
    sim.restoreExecutionState(checkpoint);
    const probs = sim.probabilities();
    assert.ok(Math.abs((probs["0"] ?? 0) - 0.5) < 1e-12, `P(0) = ${probs["0"] ?? 0}`);
    assert.ok(Math.abs((probs["1"] ?? 0) - 0.5) < 1e-12, `P(1) = ${probs["1"] ?? 0}`);
});

test("SparseStateVectorSimulator: rejects invalid checkpoints", () => {
    const sim = createSparse(1);
    assert.throws(() => sim.restoreExecutionState(null), /Invalid sparse/);
    assert.throws(() => sim.restoreExecutionState({}), /Invalid sparse/);
    assert.throws(() => sim.restoreExecutionState({ qubits: 5 }), /Invalid sparse/);
});

test("SparseStateVectorSimulator: RNG state preserved across checkpoint/restore", () => {
    const simA = createSparse(1, { seed: 11 });
    simA.initialize(1);
    simA.apply({ opcode: "h", targets: [0] });
    const o1 = simA.measureNow(0);
    const { checkpoint } = simA.captureExecutionState(1);
    const o2 = simA.measureNow(0); // consume more randomness

    const simB = createSparse(1, { seed: 999 }); // different seed
    simB.restoreExecutionState(checkpoint); // restores rng state
    const o3 = simB.measureNow(0); // should match o2 (same rng state after capture)
    assert.equal(o3, o2);
});

// ---------------------------------------------------------------------------
// Registry integration
// ---------------------------------------------------------------------------

test("SparseStateVectorSimulator: engine registered in EngineRegistry", () => {
    assert.ok(defaultEngineRegistry.hasEngine("sparse-state-vector"));
    const meta = defaultEngineRegistry.getEngineMetadata("sparse-state-vector");
    assert.equal(meta.id, "sparse-state-vector");
    assert.equal(meta.category, "simulator");
    assert.ok(Array.isArray(meta.capabilities) && meta.capabilities.length > 0);
});

test("SparseStateVectorSimulator: createEngine returns working instance", () => {
    const sim = defaultEngineRegistry.createEngine("sparse-state-vector", { seed: 42 });
    assert.ok(sim instanceof SparseStateVectorSimulator);
    sim.initialize(1);
    sim.apply({ opcode: "h", targets: [0] });
    const probs = sim.probabilities();
    assert.ok(Math.abs(probs["0"] - 0.5) < 1e-12);
});

test("SparseStateVectorSimulator: explicit engine selection works (recommendEngine unchanged)", () => {
    // recommendEngine is conservative: non-Clifford -> state-vector, Clifford -> stabilizer.
    // Explicit createEngine("sparse-state-vector") must still work regardless.
    const clifford = defaultEngineRegistry.recommendEngine({
        operations: [{ opcode: "h", targets: [0] }, { opcode: "cx", targets: [1], controls: [0] }],
    });
    assert.equal(clifford, "stabilizer");
    const nonClifford = defaultEngineRegistry.recommendEngine({
        operations: [{ opcode: "t", targets: [0] }],
    });
    assert.equal(nonClifford, "state-vector");
    // But explicit sparse selection works:
    const sim = defaultEngineRegistry.createEngine("sparse-state-vector", { seed: 1 });
    sim.initialize(1);
    sim.apply({ opcode: "t", targets: [0] });
    assert.equal(sim.n, 1);
});

// ---------------------------------------------------------------------------
// runIR result shape and limits
// ---------------------------------------------------------------------------

test("SparseStateVectorSimulator.runIR: result shape for unitary circuit", async () => {
    const sim = createSparse(2, { seed: 42 });
    const result = await sim.runIR({
        qubits: 2,
        operations: [
            { opcode: "h", targets: [0] },
            { opcode: "cx", targets: [1], controls: [0] },
        ],
    }, 1);
    assert.equal(result.shots, 1);
    assert.equal(result.executionMode, "unitary");
    assert.equal(result.probabilitiesAreEmpirical, false);
    assert.equal(result.stateVectorAvailable, true);
    assert.ok(Array.isArray(result.stateVector));
    assert.ok(Array.isArray(result.registers));
    assert.ok(Array.isArray(result.amplitudes));
    assert.ok(result.elapsedMs >= 0);
    assert.equal(result.sparseInfo.engine, "sparse");
});

test("SparseStateVectorSimulator.runIR: result shape for measurement trajectory", async () => {
    const sim = createSparse(1, { seed: 42 });
    const result = await sim.runIR({
        qubits: 1,
        operations: [{ opcode: "h", targets: [0] }, { opcode: "measure", targets: [0] }],
    }, 512);
    assert.equal(result.executionMode, "trajectory");
    assert.equal(result.probabilitiesAreEmpirical, true);
    assert.equal(result.stateVectorAvailable, false);
    assert.ok(Array.isArray(result.stateVector));
    assert.ok(Array.isArray(result.registers));
    const total = Object.values(result.counts).reduce((a, b) => a + b, 0);
    assert.equal(total, 512);
});

// ---------------------------------------------------------------------------
// Per-qubit registers (Bloch vectors)
// ---------------------------------------------------------------------------

test("SparseStateVectorSimulator: registers for |0⟩", () => {
    const sim = createSparse(1);
    sim.initialize(1);
    const regs = sim.registers();
    assert.equal(regs.length, 1);
    assert.equal(regs[0].qubit, 0);
    assert.ok(Math.abs(regs[0].zero - 1) < 1e-12);
    assert.ok(Math.abs(regs[0].one) < 1e-12);
    assert.ok(Math.abs(regs[0].bloch.z - 1) < 1e-12);
});

test("SparseStateVectorSimulator: registers for |+⟩", () => {
    const sim = createSparse(1);
    sim.initialize(1);
    sim.apply({ opcode: "h", targets: [0] });
    const regs = sim.registers();
    assert.ok(Math.abs(regs[0].zero - 0.5) < 1e-12);
    assert.ok(Math.abs(regs[0].one - 0.5) < 1e-12);
    assert.ok(Math.abs(regs[0].bloch.x - 1) < 1e-12);
    assert.ok(Math.abs(regs[0].bloch.z) < 1e-12);
});
