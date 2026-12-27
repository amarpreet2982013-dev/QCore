"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { StabilizerSimulator } = require("../../StabilizerSimulator");
const { StateVectorSimulator } = require("../../StateVectorSimulator");
const { defaultEngineRegistry } = require("../../EngineRegistry");

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function probabilitiesFromCounts(counts, shots) {
    const probs = {};
    for (const [state, count] of Object.entries(counts)) {
        probs[state] = count / shots;
    }
    return probs;
}

function runsCliffordCircuit(sim, operations) {
    sim.initialize(operations.qubits || 1);
    for (const op of operations.ops || []) {
        sim.apply(op);
    }
}

// ---------------------------------------------------------------------------
// Initialization and tableau invariants
// ---------------------------------------------------------------------------

test("StabilizerSimulator: initializes to |0...0⟩ for 1 qubit", () => {
    const sim = new StabilizerSimulator();
    sim.initialize(1);
    assert.equal(sim.n, 1);
    // |0⟩: g_0 = Z, so M[0][1] = 1, sign[0] = 0; h_0 = X, so M[1][0] = 1, sign[1] = 0
    const M = sim.tableau.M;
    const sign = sim.tableau.sign;
    assert.equal(M[0 * 2 + 1], 1, "g_0 should have Z on qubit 0");
    assert.equal(M[0 * 2 + 0], 0, "g_0 should not have X on qubit 0");
    assert.equal(M[1 * 2 + 0], 1, "h_0 should have X on qubit 0");
    assert.equal(M[1 * 2 + 1], 0, "h_0 should not have Z on qubit 0");
    assert.equal(sign[0], 0);
    assert.equal(sign[1], 0);
});

test("StabilizerSimulator: initializes to |0...0⟩ for 2 qubits", () => {
    const sim = new StabilizerSimulator();
    sim.initialize(2);
    assert.equal(sim.n, 2);
    const M = sim.tableau.M;
    const sign = sim.tableau.sign;
    const size = 4;
    // g_0 = ZI: M[0][2] = 1 (Z on q0)
    // g_1 = IZ: M[1][3] = 1 (Z on q1)
    // h_0 = XI: M[2][0] = 1 (X on q0)
    // h_1 = IX: M[3][1] = 1 (X on q1)
    assert.equal(M[0 * size + 2], 1);
    assert.equal(M[0 * size + 3], 0);
    assert.equal(M[1 * size + 2], 0);
    assert.equal(M[1 * size + 3], 1);
    assert.equal(M[2 * size + 0], 1);
    assert.equal(M[2 * size + 1], 0);
    assert.equal(M[3 * size + 0], 0);
    assert.equal(M[3 * size + 1], 1);
    for (let i = 0; i < 4; i++) {
        assert.equal(sign[i], 0);
    }
});

test("StabilizerSimulator: rejects qubit count out of range", () => {
    const sim = new StabilizerSimulator({ maxQubits: 5 });
    assert.throws(() => sim.initialize(0), /supports 1–5/);
    assert.throws(() => sim.initialize(6), /supports 1–5/);
    assert.throws(() => sim.initialize(-1), /supports 1–5/);
    assert.throws(() => sim.initialize(1.5), /supports 1–5/);
});

// ---------------------------------------------------------------------------
// Single-qubit Clifford gates
// ---------------------------------------------------------------------------

test("StabilizerSimulator: H on |0⟩ gives |+⟩", () => {
    const sim = new StabilizerSimulator();
    sim.initialize(1);
    sim.apply({ opcode: "h", targets: [0] });
    // After H: g_0 = X (M[0][0] = 1), h_0 = Z (M[1][1] = 1)
    const M = sim.tableau.M;
    const sign = sim.tableau.sign;
    assert.equal(M[0 * 2 + 0], 1, "g_0 should have X on qubit 0 after H");
    assert.equal(M[0 * 2 + 1], 0, "g_0 should not have Z on qubit 0 after H");
    assert.equal(M[1 * 2 + 0], 0, "h_0 should not have X on qubit 0 after H");
    assert.equal(M[1 * 2 + 1], 1, "h_0 should have Z on qubit 0 after H");
    assert.equal(sign[0], 0);
    assert.equal(sign[1], 0);
});

test("StabilizerSimulator: H on |+⟩ gives |0⟩", () => {
    const sim = new StabilizerSimulator();
    sim.initialize(1);
    sim.apply({ opcode: "h", targets: [0] }); // |0⟩ → |+⟩
    sim.apply({ opcode: "h", targets: [0] }); // |+⟩ → |0⟩
    const M = sim.tableau.M;
    // Back to |0⟩: g_0 = Z (M[0][1] = 1), h_0 = X (M[1][0] = 1)
    assert.equal(M[0 * 2 + 1], 1);
    assert.equal(M[0 * 2 + 0], 0);
    assert.equal(M[1 * 2 + 0], 1);
    assert.equal(M[1 * 2 + 1], 0);
});

test("StabilizerSimulator: X on |0⟩ gives |1⟩", () => {
    const sim = new StabilizerSimulator();
    sim.initialize(1);
    sim.apply({ opcode: "x", targets: [0] });
    // After X: g_0 = -Z (sign[0] = 1), h_0 = X
    const M = sim.tableau.M;
    const sign = sim.tableau.sign;
    assert.equal(M[0 * 2 + 1], 1, "g_0 should still have Z on qubit 0");
    assert.equal(sign[0], 1, "g_0 sign should flip after X");
    assert.equal(M[1 * 2 + 0], 1, "h_0 should still have X on qubit 0");
    assert.equal(sign[1], 0);
});

test("StabilizerSimulator: X on |1⟩ gives |0⟩", () => {
    const sim = new StabilizerSimulator();
    sim.initialize(1);
    sim.apply({ opcode: "x", targets: [0] }); // |0⟩ → |1⟩
    sim.apply({ opcode: "x", targets: [0] }); // |1⟩ → |0⟩
    const M = sim.tableau.M;
    const sign = sim.tableau.sign;
    assert.equal(M[0 * 2 + 1], 1);
    assert.equal(sign[0], 0, "sign should be back to 0 after two X gates");
    assert.equal(M[1 * 2 + 0], 1);
    assert.equal(sign[1], 0);
});

test("StabilizerSimulator: Z on |+⟩ gives |-⟩", () => {
    const sim = new StabilizerSimulator();
    sim.initialize(1);
    sim.apply({ opcode: "h", targets: [0] }); // |0⟩ → |+⟩: g_0 = X
    sim.apply({ opcode: "z", targets: [0] }); // Z on |+⟩: flip sign of rows with X on q0
    const M = sim.tableau.M;
    const sign = sim.tableau.sign;
    assert.equal(M[0 * 2 + 0], 1, "g_0 should have X on qubit 0");
    assert.equal(sign[0], 1, "g_0 sign should flip after Z on |+⟩");
});

test("StabilizerSimulator: S on |+⟩ gives |+i⟩", () => {
    const sim = new StabilizerSimulator();
    sim.initialize(1);
    sim.apply({ opcode: "h", targets: [0] }); // |0⟩ → |+⟩: g_0 = X
    sim.apply({ opcode: "s", targets: [0] }); // S X S† = Y: toggle Z on q0, sign stays (z was 0)
    const M = sim.tableau.M;
    const sign = sim.tableau.sign;
    // After S: g_0 = Y (X=1, Z=1)
    assert.equal(M[0 * 2 + 0], 1, "g_0 should have X on qubit 0 after S");
    assert.equal(M[0 * 2 + 1], 1, "g_0 should have Z on qubit 0 after S");
    assert.equal(sign[0], 0, "sign should not flip for X-only row");
});

test("StabilizerSimulator: S† on |+⟩ gives |-i⟩", () => {
    const sim = new StabilizerSimulator();
    sim.initialize(1);
    sim.apply({ opcode: "h", targets: [0] }); // |0⟩ → |+⟩: g_0 = X
    sim.apply({ opcode: "sdg", targets: [0] }); // S† X S = -Y: X-only row flips sign
    const M = sim.tableau.M;
    const sign = sim.tableau.sign;
    assert.equal(M[0 * 2 + 0], 1, "g_0 should have X on qubit 0 after S†");
    assert.equal(M[0 * 2 + 1], 1, "g_0 should have Z on qubit 0 after S†");
    assert.equal(sign[0], 1, "g_0 sign should flip after S† on |+⟩");
});

test("StabilizerSimulator: Y on |0⟩ gives i|1⟩ (sign flip)", () => {
    const sim = new StabilizerSimulator();
    sim.initialize(1); // g_0 = Z
    sim.apply({ opcode: "y", targets: [0] }); // Y on |0⟩: flip sign of rows with exactly one of X/Z
    const M = sim.tableau.M;
    const sign = sim.tableau.sign;
    // g_0 = Z has Z on q0 (x=0, z=1): x !== z, so sign flips
    assert.equal(M[0 * 2 + 1], 1, "g_0 should still have Z on qubit 0");
    assert.equal(sign[0], 1, "g_0 sign should flip after Y on |0⟩");
});

// ---------------------------------------------------------------------------
// Two-qubit Clifford gates
// ---------------------------------------------------------------------------

test("StabilizerSimulator: CNOT creates Bell state from |+0⟩", () => {
    const sim = new StabilizerSimulator();
    sim.initialize(2);
    sim.apply({ opcode: "h", targets: [0] }); // |+0⟩: g_0 = XI, g_1 = IZ
    sim.apply({ opcode: "cx", controls: [0], targets: [1] }); // CNOT(0→1)
    // After CNOT: g_0 = XX, g_1 = ZZ
    const M = sim.tableau.M;
    const size = 4;
    // g_0 = XX: M[0][0]=1, M[0][1]=1
    assert.equal(M[0 * size + 0], 1, "g_0 should have X on q0");
    assert.equal(M[0 * size + 1], 1, "g_0 should have X on q1");
    assert.equal(M[0 * size + 2], 0, "g_0 should not have Z on q0");
    assert.equal(M[0 * size + 3], 0, "g_0 should not have Z on q1");
    // g_1 = ZZ: M[1][2]=1, M[1][3]=1
    assert.equal(M[1 * size + 2], 1, "g_1 should have Z on q0");
    assert.equal(M[1 * size + 3], 1, "g_1 should have Z on q1");
});

test("StabilizerSimulator: Bell state probabilities P(00)=P(11)=0.5", () => {
    const sim = new StabilizerSimulator();
    sim.initialize(2);
    sim.apply({ opcode: "h", targets: [0] });
    sim.apply({ opcode: "cx", controls: [0], targets: [1] });
    const probs = sim.probabilities();
    assert.ok(Math.abs(probs["00"] - 0.5) < 1e-12, `P(00) = ${probs["00"]}`);
    assert.ok(Math.abs(probs["11"] - 0.5) < 1e-12, `P(11) = ${probs["11"]}`);
    assert.ok(Math.abs(probs["01"] ?? 0) < 1e-12, `P(01) = ${probs["01"] ?? 0}`);
    assert.ok(Math.abs(probs["10"] ?? 0) < 1e-12, `P(10) = ${probs["10"] ?? 0}`);
});

test("StabilizerSimulator: CZ on |++⟩", () => {
    const sim = new StabilizerSimulator();
    sim.initialize(2);
    sim.apply({ opcode: "h", targets: [0] });
    sim.apply({ opcode: "h", targets: [1] });
    sim.apply({ opcode: "cz", controls: [0], targets: [1] });
    // CZ|++⟩ = (|00⟩ + |01⟩ + |10⟩ - |11⟩)/2: all probabilities 0.25
    const probs = sim.probabilities();
    for (const b of ["00", "01", "10", "11"]) {
        assert.ok(Math.abs(probs[b] - 0.25) < 1e-12, `P(${b}) = ${probs[b]}`);
    }
});

test("StabilizerSimulator: SWAP exchanges qubits", () => {
    const sim = new StabilizerSimulator();
    sim.initialize(2);
    sim.apply({ opcode: "x", targets: [0] }); // |10⟩: g_0 = -ZI, g_1 = IZ
    sim.apply({ opcode: "swap", targets: [0, 1] }); // SWAP: |01⟩
    // After SWAP: g_0 = IZ (Z on q1), g_1 = -ZI (Z on q0)
    const M = sim.tableau.M;
    const size = 4;
    assert.equal(M[0 * size + 3], 1, "g_0 should have Z on q1 after SWAP");
    assert.equal(M[0 * size + 2], 0, "g_0 should not have Z on q0 after SWAP");
    assert.equal(M[1 * size + 2], 1, "g_1 should have Z on q0 after SWAP");
    assert.equal(M[1 * size + 3], 0, "g_1 should not have Z on q1 after SWAP");
    const probs = sim.probabilities();
    assert.ok(Math.abs(probs["10"] - 1) < 1e-12, `P(10) = ${probs["10"]}`);
});

// ---------------------------------------------------------------------------
// GHZ state
// ---------------------------------------------------------------------------

test("StabilizerSimulator: GHZ state probabilities P(000)=P(111)=0.5", () => {
    const sim = new StabilizerSimulator();
    sim.initialize(3);
    sim.apply({ opcode: "h", targets: [0] });
    sim.apply({ opcode: "cx", controls: [0], targets: [1] });
    sim.apply({ opcode: "cx", controls: [1], targets: [2] });
    const probs = sim.probabilities();
    assert.ok(Math.abs(probs["000"] - 0.5) < 1e-12, `P(000) = ${probs["000"]}`);
    assert.ok(Math.abs(probs["111"] - 0.5) < 1e-12, `P(111) = ${probs["111"]}`);
    assert.ok(Math.abs(probs["001"] ?? 0) < 1e-12);
    assert.ok(Math.abs(probs["010"] ?? 0) < 1e-12);
    assert.ok(Math.abs(probs["011"] ?? 0) < 1e-12);
    assert.ok(Math.abs(probs["100"] ?? 0) < 1e-12);
    assert.ok(Math.abs(probs["101"] ?? 0) < 1e-12);
    assert.ok(Math.abs(probs["110"] ?? 0) < 1e-12);
});

// ---------------------------------------------------------------------------
// Measurement
// ---------------------------------------------------------------------------

test("StabilizerSimulator: deterministic measurement of |0⟩ gives 0", () => {
    const sim = new StabilizerSimulator({ seed: 42 });
    sim.initialize(1);
    const outcome = sim.measureNow(0);
    assert.equal(outcome, 0);
});

test("StabilizerSimulator: deterministic measurement of |1⟩ gives 1", () => {
    const sim = new StabilizerSimulator({ seed: 42 });
    sim.initialize(1);
    sim.apply({ opcode: "x", targets: [0] });
    const outcome = sim.measureNow(0);
    assert.equal(outcome, 1);
});

test("StabilizerSimulator: Bell state measurement gives correlated outcomes", () => {
    const sim = new StabilizerSimulator({ seed: 42 });
    sim.initialize(2);
    sim.apply({ opcode: "h", targets: [0] });
    sim.apply({ opcode: "cx", controls: [0], targets: [1] });
    const m0 = sim.measureNow(0);
    const m1 = sim.measureNow(1);
    assert.equal(m0, m1, "Bell state measurements should be correlated");
});

test("StabilizerSimulator: random measurement of |+⟩ gives 0 or 1", () => {
    const sim = new StabilizerSimulator({ seed: 42 });
    sim.initialize(1);
    sim.apply({ opcode: "h", targets: [0] });
    const outcome = sim.measureNow(0);
    assert.ok(outcome === 0 || outcome === 1, `outcome should be 0 or 1, got ${outcome}`);
});

test("StabilizerSimulator: measurement of |+⟩ with seed gives reproducible results", () => {
    const sim1 = new StabilizerSimulator({ seed: 123 });
    sim1.initialize(1);
    sim1.apply({ opcode: "h", targets: [0] });
    const o1 = sim1.measureNow(0);

    const sim2 = new StabilizerSimulator({ seed: 123 });
    sim2.initialize(1);
    sim2.apply({ opcode: "h", targets: [0] });
    const o2 = sim2.measureNow(0);

    assert.equal(o1, o2);
});

// ---------------------------------------------------------------------------
// Reset
// ---------------------------------------------------------------------------

test("StabilizerSimulator: reset |1⟩ to |0⟩", () => {
    const sim = new StabilizerSimulator({ seed: 42 });
    sim.initialize(1);
    sim.apply({ opcode: "x", targets: [0] }); // |1⟩
    sim.apply({ opcode: "reset", targets: [0] }); // reset to |0⟩
    const probs = sim.probabilities();
    assert.ok(Math.abs(probs["0"] - 1) < 1e-12, `P(0) = ${probs["0"]}`);
    assert.ok(Math.abs(probs["1"] ?? 0) < 1e-12, `P(1) = ${probs["1"] ?? 0}`);
});

test("StabilizerSimulator: reset entangled qubit disentangles Bell state", () => {
    const sim = new StabilizerSimulator({ seed: 42 });
    sim.initialize(2);
    sim.apply({ opcode: "h", targets: [0] });
    sim.apply({ opcode: "cx", controls: [0], targets: [1] }); // Bell state
    sim.apply({ opcode: "reset", targets: [0] }); // reset q0 to |0⟩
    const probs = sim.probabilities();
    // After resetting q0 of Bell state: q0 is always |0⟩
    // State is |00⟩ or |01⟩ depending on measurement outcome
    const pQ0Zero = (probs["00"] ?? 0) + (probs["10"] ?? 0);
    assert.ok(Math.abs(pQ0Zero - 1) < 1e-12, `P(q0=0) = ${pQ0Zero}`);
    assert.ok(Math.abs((probs["01"] ?? 0) + (probs["11"] ?? 0)) < 1e-12, `P(q0=1) should be 0`);
});

// ---------------------------------------------------------------------------
// Unsupported gates
// ---------------------------------------------------------------------------

test("StabilizerSimulator: rejects T gate", () => {
    const sim = new StabilizerSimulator();
    sim.initialize(1);
    assert.throws(
        () => sim.apply({ opcode: "t", targets: [0] }),
        /Stabilizer engine does not support non-Clifford gate 't'/
    );
});

test("StabilizerSimulator: rejects T† gate", () => {
    const sim = new StabilizerSimulator();
    sim.initialize(1);
    assert.throws(
        () => sim.apply({ opcode: "tdg", targets: [0] }),
        /Stabilizer engine does not support non-Clifford gate 'tdg'/
    );
});

test("StabilizerSimulator: rejects RX gate", () => {
    const sim = new StabilizerSimulator();
    sim.initialize(1);
    assert.throws(
        () => sim.apply({ opcode: "rx", targets: [0], params: [0.5] }),
        /Stabilizer engine does not support non-Clifford gate 'rx'/
    );
});

test("StabilizerSimulator: rejects RY gate", () => {
    const sim = new StabilizerSimulator();
    sim.initialize(1);
    assert.throws(
        () => sim.apply({ opcode: "ry", targets: [0], params: [0.5] }),
        /Stabilizer engine does not support non-Clifford gate 'ry'/
    );
});

test("StabilizerSimulator: rejects RZ gate", () => {
    const sim = new StabilizerSimulator();
    sim.initialize(1);
    assert.throws(
        () => sim.apply({ opcode: "rz", targets: [0], params: [0.5] }),
        /Stabilizer engine does not support non-Clifford gate 'rz'/
    );
});

test("StabilizerSimulator: rejects U1 gate", () => {
    const sim = new StabilizerSimulator();
    sim.initialize(1);
    assert.throws(
        () => sim.apply({ opcode: "u1", targets: [0], params: [0.5] }),
        /Stabilizer engine does not support non-Clifford gate 'u1'/
    );
});

test("StabilizerSimulator: rejects U3 gate", () => {
    const sim = new StabilizerSimulator();
    sim.initialize(1);
    assert.throws(
        () => sim.apply({ opcode: "u3", targets: [0], params: [0.5, 0.5, 0.5] }),
        /Stabilizer engine does not support non-Clifford gate 'u3'/
    );
});

test("StabilizerSimulator: rejects CCX gate", () => {
    const sim = new StabilizerSimulator();
    sim.initialize(3);
    assert.throws(
        () => sim.apply({ opcode: "ccx", controls: [0, 1], targets: [2] }),
        /Stabilizer engine does not support non-Clifford gate 'ccx'/
    );
});

test("StabilizerSimulator: rejects unknown opcode", () => {
    const sim = new StabilizerSimulator();
    sim.initialize(1);
    assert.throws(
        () => sim.apply({ opcode: "foo", targets: [0] }),
        /Stabilizer engine does not support non-Clifford gate 'foo'/
    );
});

test("StabilizerSimulator: supportsGate returns correct booleans", () => {
    const sim = new StabilizerSimulator();
    const supported = ["h", "x", "y", "z", "s", "sdg", "cx", "cz", "swap", "measure", "reset"];
    const unsupported = ["t", "tdg", "rx", "ry", "rz", "u1", "u3", "ccx", "foo"];
    for (const op of supported) {
        assert.ok(sim.supportsGate(op), `${op} should be supported`);
    }
    for (const op of unsupported) {
        assert.ok(!sim.supportsGate(op), `${op} should not be supported`);
    }
});

// ---------------------------------------------------------------------------
// runIR
// ---------------------------------------------------------------------------

test("StabilizerSimulator.runIR: Bell state via runIR", async () => {
    const sim = new StabilizerSimulator({ seed: 42 });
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
});

test("StabilizerSimulator.runIR: GHZ state via runIR", async () => {
    const sim = new StabilizerSimulator({ seed: 42 });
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
});

test("StabilizerSimulator.runIR: rejects qubits > maxQubits", async () => {
    const sim = new StabilizerSimulator({ maxQubits: 2 });
    await assert.rejects(
        sim.runIR({
            qubits: 3,
            operations: [{ opcode: "h", targets: [0] }],
        }, 1),
        /supports 1–2/
    );
});

test("StabilizerSimulator.runIR: rejects non-Clifford gate", async () => {
    const sim = new StabilizerSimulator();
    await assert.rejects(
        sim.runIR({
            qubits: 1,
            operations: [{ opcode: "t", targets: [0] }],
        }, 1),
        /Stabilizer engine does not support non-Clifford gate 't'/
    );
});

// ---------------------------------------------------------------------------
// State-vector cross-validation
// ---------------------------------------------------------------------------

test("StabilizerSimulator: matches state-vector for H|0⟩", () => {
    const sim = new StabilizerSimulator({ seed: 42 });
    sim.initialize(1);
    sim.apply({ opcode: "h", targets: [0] });
    const stabProbs = sim.probabilities();

    const sv = new StateVectorSimulator({ seed: 42, maxQubits: 2 });
    sv.initialize(1);
    sv.apply({ opcode: "h", targets: [0] });
    const svProbs = {};
    const dim = 2;
    for (let i = 0; i < dim; i++) {
        const p = sv.real[i] ** 2 + sv.imaginary[i] ** 2;
        if (p > 1e-12) {
            svProbs[i.toString(2).padStart(1, "0")] = p;
        }
    }

    assert.ok(Math.abs(stabProbs["0"] - svProbs["0"]) < 1e-12);
    assert.ok(Math.abs(stabProbs["1"] - svProbs["1"]) < 1e-12);
});

test("StabilizerSimulator: matches state-vector for Bell state", () => {
    const sim = new StabilizerSimulator({ seed: 42 });
    sim.initialize(2);
    sim.apply({ opcode: "h", targets: [0] });
    sim.apply({ opcode: "cx", controls: [0], targets: [1] });
    const stabProbs = sim.probabilities();

    const sv = new StateVectorSimulator({ seed: 42, maxQubits: 2 });
    sv.initialize(2);
    sv.apply({ opcode: "h", targets: [0] });
    sv.apply({ opcode: "cx", targets: [1], controls: [0] });
    const svProbs = {};
    const dim = 4;
    for (let i = 0; i < dim; i++) {
        const p = sv.real[i] ** 2 + sv.imaginary[i] ** 2;
        if (p > 1e-12) {
            svProbs[i.toString(2).padStart(2, "0")] = p;
        }
    }

    for (const b of ["00", "01", "10", "11"]) {
        const sp = stabProbs[b] ?? 0;
        const svp = svProbs[b] ?? 0;
        assert.ok(Math.abs(sp - svp) < 1e-12, `P(${b}): stab=${sp}, sv=${svp}`);
    }
});

test("StabilizerSimulator: matches state-vector for random Clifford circuit (3 qubits)", () => {
    const sim = new StabilizerSimulator({ seed: 7 });
    sim.initialize(3);
    sim.apply({ opcode: "h", targets: [0] });
    sim.apply({ opcode: "h", targets: [1] });
    sim.apply({ opcode: "cx", controls: [0], targets: [1] });
    sim.apply({ opcode: "s", targets: [2] });
    sim.apply({ opcode: "cz", controls: [1], targets: [2] });
    sim.apply({ opcode: "h", targets: [2] });
    const stabProbs = sim.probabilities();

    const sv = new StateVectorSimulator({ seed: 7, maxQubits: 3 });
    sv.initialize(3);
    sv.apply({ opcode: "h", targets: [0] });
    sv.apply({ opcode: "h", targets: [1] });
    sv.apply({ opcode: "cx", targets: [1], controls: [0] });
    sv.apply({ opcode: "s", targets: [2] });
    sv.apply({ opcode: "cz", targets: [2], controls: [1] });
    sv.apply({ opcode: "h", targets: [2] });
    const svProbs = {};
    const dim = 8;
    for (let i = 0; i < dim; i++) {
        const p = sv.real[i] ** 2 + sv.imaginary[i] ** 2;
        if (p > 1e-12) {
            svProbs[i.toString(2).padStart(3, "0")] = p;
        }
    }

    for (let b = 0; b < 8; b++) {
        const key = b.toString(2).padStart(3, "0");
        const sp = stabProbs[key] ?? 0;
        const svp = svProbs[key] ?? 0;
        assert.ok(Math.abs(sp - svp) < 1e-12, `P(${key}) = ${sp}, state-vector = ${svp}`);
    }
});

// ---------------------------------------------------------------------------
// Probabilities sum to 1
// ---------------------------------------------------------------------------

test("StabilizerSimulator: probabilities sum to 1 for Bell state", () => {
    const sim = new StabilizerSimulator();
    sim.initialize(2);
    sim.apply({ opcode: "h", targets: [0] });
    sim.apply({ opcode: "cx", controls: [0], targets: [1] });
    const probs = sim.probabilities();
    const sum = Object.values(probs).reduce((a, b) => a + b, 0);
    assert.ok(Math.abs(sum - 1) < 1e-12, `Sum of probabilities = ${sum}`);
});

// ---------------------------------------------------------------------------
// Seeded reproducibility
// ---------------------------------------------------------------------------

test("StabilizerSimulator: same seed gives identical results", async () => {
    const sim1 = new StabilizerSimulator({ seed: 42 });
    const sim2 = new StabilizerSimulator({ seed: 42 });
    const r1 = await sim1.runIR({
        qubits: 2,
        operations: [
            { opcode: "h", targets: [0] },
            { opcode: "cx", targets: [1], controls: [0] },
        ],
    }, 100);
    const r2 = await sim2.runIR({
        qubits: 2,
        operations: [
            { opcode: "h", targets: [0] },
            { opcode: "cx", targets: [1], controls: [0] },
        ],
    }, 100);
    assert.deepStrictEqual(r1.counts, r2.counts);
    assert.deepStrictEqual(r1.probabilities, r2.probabilities);
});

// ---------------------------------------------------------------------------
// Checkpoint/restore
// ---------------------------------------------------------------------------

test("StabilizerSimulator: checkpoint/restore preserves state", () => {
    const sim = new StabilizerSimulator({ seed: 42 });
    sim.initialize(2);
    sim.apply({ opcode: "h", targets: [0] });
    sim.apply({ opcode: "cx", controls: [0], targets: [1] });
    const probsBefore = sim.probabilities();

    const { checkpoint } = sim.captureExecutionState(1);

    // Apply more operations
    sim.apply({ opcode: "z", targets: [0] });
    const probsAfterZ = sim.probabilities();
    // Z on q0 of Bell state changes phase but not probabilities
    assert.ok(Math.abs(probsAfterZ["00"] - 0.5) < 1e-12);
    assert.ok(Math.abs(probsAfterZ["11"] - 0.5) < 1e-12);

    // Restore
    sim.restoreExecutionState(checkpoint);
    const probsRestored = sim.probabilities();
    assert.ok(Math.abs(probsRestored["00"] - probsBefore["00"]) < 1e-12);
    assert.ok(Math.abs(probsRestored["11"] - probsBefore["11"]) < 1e-12);
});

test("StabilizerSimulator: checkpoint/restore with seeded RNG gives identical measurements", () => {
    const sim1 = new StabilizerSimulator({ seed: 99 });
    sim1.initialize(1);
    sim1.apply({ opcode: "h", targets: [0] });
    const m1 = sim1.measureNow(0);
    const { checkpoint } = sim1.captureExecutionState(1);
    const m1b = sim1.measureNow(0);

    const sim2 = new StabilizerSimulator({ seed: 99 });
    sim2.initialize(1);
    sim2.apply({ opcode: "h", targets: [0] });
    sim2.restoreExecutionState(checkpoint);
    const m2 = sim2.measureNow(0);

    assert.equal(m1, m2);
});

test("StabilizerSimulator: rejects invalid checkpoint", () => {
    const sim = new StabilizerSimulator();
    assert.throws(() => sim.restoreExecutionState(null), /Invalid stabilizer/);
    assert.throws(() => sim.restoreExecutionState({}), /Invalid stabilizer/);
});

// ---------------------------------------------------------------------------
// Registry integration
// ---------------------------------------------------------------------------

test("StabilizerSimulator: engine registered in EngineRegistry", () => {
    assert.ok(defaultEngineRegistry.hasEngine("stabilizer"));
    const meta = defaultEngineRegistry.getEngineMetadata("stabilizer");
    assert.equal(meta.id, "stabilizer");
    assert.equal(meta.category, "simulator");
});

test("StabilizerSimulator: createEngine returns working instance", () => {
    const sim = defaultEngineRegistry.createEngine("stabilizer", { seed: 42 });
    assert.ok(sim instanceof StabilizerSimulator);
    sim.initialize(1);
    sim.apply({ opcode: "h", targets: [0] });
    const probs = sim.probabilities();
    assert.ok(Math.abs(probs["0"] - 0.5) < 1e-12);
});

test("StabilizerSimulator: recommendEngine returns stabilizer for Clifford circuit", () => {
    const rec = defaultEngineRegistry.recommendEngine({
        qubits: 2,
        operations: [
            { opcode: "h", targets: [0] },
            { opcode: "cx", targets: [1], controls: [0] },
        ],
    });
    assert.equal(rec, "stabilizer");
});

test("StabilizerSimulator: recommendEngine returns state-vector for non-Clifford circuit", () => {
    const rec = defaultEngineRegistry.recommendEngine({
        qubits: 1,
        operations: [{ opcode: "t", targets: [0] }],
    });
    assert.equal(rec, "state-vector");
});

// ---------------------------------------------------------------------------
// getLimits and estimateMemoryMB
// ---------------------------------------------------------------------------

test("StabilizerSimulator: getLimits returns correct structure", () => {
    const sim = new StabilizerSimulator();
    const limits = sim.getLimits();
    assert.equal(limits.engineType, "stabilizer");
    assert.equal(limits.maxQubits, 100);
    assert.ok(limits.maxOperations > 0);
    assert.ok(limits.maxShots > 0);
    assert.ok(limits.memoryBudgetMB > 0);
});

test("StabilizerSimulator: estimateMemoryMB returns polynomial scaling", () => {
    const sim = new StabilizerSimulator();
    const e1 = sim.estimateMemoryMB(10);
    const e2 = sim.estimateMemoryMB(20);
    // Memory scales as O(n^2): 20 qubits should use ~4x the memory of 10 qubits
    assert.ok(e2.tableauMB > e1.tableauMB);
    assert.ok(e2.tableauMB <= e1.tableauMB * 4.1, "Memory should scale quadratically");
});

// ---------------------------------------------------------------------------
// Large-qubit smoke test
// ---------------------------------------------------------------------------

test("StabilizerSimulator: 20-qubit Clifford circuit executes", () => {
    const sim = new StabilizerSimulator({ maxQubits: 25 });
    sim.initialize(20);
    for (let q = 0; q < 20; q += 2) {
        sim.apply({ opcode: "h", targets: [q] });
        sim.apply({ opcode: "cx", controls: [q], targets: [q + 1] });
    }
    // For n=20 > 12, probabilities() returns {} (exponential limit).
    // Just verify the circuit executes without error.
    assert.equal(sim.n, 20);
    // Verify the tableau is well-formed (all stabilizers commute).
    // Each pair (q, q+1) should be in a Bell-like state after H+CNOT.
    // We can check this by verifying the simulator state is valid.
    assert.ok(sim.tableau !== null);
    assert.equal(sim.tableau.M.length, 40 * 40); // 2n × 2n = 40 × 40
    assert.equal(sim.tableau.sign.length, 40); // 2n = 40
});

// ---------------------------------------------------------------------------
// stateVector() and amplitudes() limits
// ---------------------------------------------------------------------------

test("StabilizerSimulator: stateVector() works for small n", () => {
    const sim = new StabilizerSimulator();
    sim.initialize(2);
    sim.apply({ opcode: "h", targets: [0] });
    sim.apply({ opcode: "cx", controls: [0], targets: [1] });
    const sv = sim.stateVector();
    assert.ok(Array.isArray(sv));
    assert.ok(sv.length > 0);
});

test("StabilizerSimulator: stateVector() throws for n > 12", () => {
    const sim = new StabilizerSimulator({ maxQubits: 20 });
    sim.initialize(13);
    assert.throws(() => sim.stateVector(), /State vector enumeration not supported/);
});

test("StabilizerSimulator: amplitudes() throws for n > 12", () => {
    const sim = new StabilizerSimulator({ maxQubits: 20 });
    sim.initialize(13);
    assert.throws(() => sim.amplitudes(), /Amplitude enumeration not supported/);
});

test("StabilizerSimulator: probabilities() returns {} for n > 12", () => {
    const sim = new StabilizerSimulator({ maxQubits: 20 });
    sim.initialize(13);
    sim.apply({ opcode: "h", targets: [0] });
    const probs = sim.probabilities();
    assert.deepStrictEqual(probs, {});
});

// ---------------------------------------------------------------------------
// Regression tests for B6: stabilizer random-Clifford measurement bug
//
// The bug: in measurePauli(), the variable `baseA` was declared inside the
// stabilizer XOR `for` loop but referenced in the destabilizer fixup loop,
// causing `ReferenceError: baseA is not defined` on random measurement
// outcomes that require destabilizer symplectic-basis repair.
// Fix: hoist `const baseA = newRow;` to the outer `if (antiRow !== -1)`
// block scope.
// ---------------------------------------------------------------------------

function buildRandomCliffordIR(qubits, seed, shots) {
    const cliffordOps = ["h", "x", "y", "z", "s", "sdg", "cx", "cz", "swap"];
    let s = seed >>> 0;
    const rng = () => {
        s = (s + 0x6d2b79f5) >>> 0;
        let t = Math.imul(s ^ (s >>> 15), 1 | s);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const nOps = Math.min(50, qubits * 5);
    const operations = [];
    for (let i = 0; i < nOps; i++) {
        const op = cliffordOps[Math.floor(rng() * cliffordOps.length)];
        if (op === "cx" || op === "cz") {
            const c = Math.floor(rng() * qubits);
            let t = Math.floor(rng() * qubits);
            while (t === c) t = Math.floor(rng() * qubits);
            // Pass controls explicitly so both Stabilizer and StateVector
            // interpret the gate identically.
            operations.push({ opcode: op, targets: [t], params: [], controls: [c] });
        } else if (op === "swap") {
            const c = Math.floor(rng() * qubits);
            let t = Math.floor(rng() * qubits);
            while (t === c) t = Math.floor(rng() * qubits);
            operations.push({ opcode: op, targets: [c, t], params: [], controls: [] });
        } else {
            const q = Math.floor(rng() * qubits);
            operations.push({ opcode: op, targets: [q], params: [], controls: [] });
        }
    }
    for (let i = 0; i < qubits; i++) {
        operations.push({ opcode: "measure", targets: [i], params: [], controls: [] });
    }
    return { qubits, operations, classicalBits: qubits };
}

test("StabilizerSimulator: 4-qubit random-Clifford measurement (regression for B6)", async () => {
    const ir = buildRandomCliffordIR(4, 2, 100); // seed=2 previously failed
    const sim = new StabilizerSimulator({ maxQubits: 10, maxOperations: 10000, maxShots: 100 });
    const result = await sim.runIR(ir, 100);
    const sum = Object.values(result.probabilities).reduce((a, b) => a + b, 0);
    assert.ok(Math.abs(sum - 1) < 1e-6, `Probabilities sum to ${sum}, expected 1`);
    assert.ok(Object.keys(result.probabilities).length > 0, "Should have non-empty probabilities");
});

test("StabilizerSimulator: 8-qubit random-Clifford measurement (regression for B6)", async () => {
    const ir = buildRandomCliffordIR(8, 42, 100);
    const sim = new StabilizerSimulator({ maxQubits: 10, maxOperations: 10000, maxShots: 100 });
    const result = await sim.runIR(ir, 100);
    const sum = Object.values(result.probabilities).reduce((a, b) => a + b, 0);
    assert.ok(Math.abs(sum - 1) < 1e-6, `Probabilities sum to ${sum}, expected 1`);
    assert.ok(Object.keys(result.probabilities).length > 0, "Should have non-empty probabilities");
});

test("StabilizerSimulator: 12-qubit random-Clifford measurement (regression for B6)", async () => {
    const ir = buildRandomCliffordIR(12, 42, 100);
    const sim = new StabilizerSimulator({ maxQubits: 13, maxOperations: 10000, maxShots: 100 });
    const result = await sim.runIR(ir, 100);
    const sum = Object.values(result.probabilities).reduce((a, b) => a + b, 0);
    assert.ok(Math.abs(sum - 1) < 1e-6, `Probabilities sum to ${sum}, expected 1`);
    assert.ok(Object.keys(result.probabilities).length > 0, "Should have non-empty probabilities");
});

test("StabilizerSimulator: repeated measurements on random Clifford circuit", async () => {
    const ir = buildRandomCliffordIR(6, 7, 50);
    const sim = new StabilizerSimulator({ maxQubits: 10, maxOperations: 10000, maxShots: 50 });
    const result = await sim.runIR(ir, 50);
    const total = Object.values(result.counts).reduce((a, b) => a + b, 0);
    assert.equal(total, 50, `Total shot count should be 50, got ${total}`);
    const sum = Object.values(result.probabilities).reduce((a, b) => a + b, 0);
    assert.ok(Math.abs(sum - 1) < 1e-6, `Probabilities sum to ${sum}, expected 1`);
});

test("StabilizerSimulator: deterministic random-Clifford measurement with fixed seed", async () => {
    const ir = buildRandomCliffordIR(5, 99, 100);
    const sim1 = new StabilizerSimulator({ seed: 99, maxQubits: 10, maxOperations: 10000, maxShots: 100 });
    const sim2 = new StabilizerSimulator({ seed: 99, maxQubits: 10, maxOperations: 10000, maxShots: 100 });
    const r1 = await sim1.runIR(ir, 100);
    const r2 = await sim2.runIR(ir, 100);
    assert.deepStrictEqual(r1.counts, r2.counts, "Same seed should produce identical counts");
    assert.deepStrictEqual(r1.probabilities, r2.probabilities, "Same seed should produce identical probabilities");
});

test("StabilizerSimulator: random-Clifford measurement matches state-vector", async () => {
    const qubits = 4;
    const seed = 2;
    const shots = 1000;
    const ir = buildRandomCliffordIR(qubits, seed, shots);

    // Run stabilizer
    const stabSim = new StabilizerSimulator({ seed, maxQubits: 10, maxOperations: 10000, maxShots: shots });
    const stabResult = await stabSim.runIR(ir, shots);

    // Run state-vector for cross-validation
    const svSim = new StateVectorSimulator({ seed, maxQubits: 10, maxOperations: 10000, maxShots: shots });
    const svResult = await svSim.runIR(ir, shots);

    // Compare probability distributions (within statistical tolerance for shot-based)
    const allBasis = new Set([...Object.keys(stabResult.probabilities), ...Object.keys(svResult.probabilities)]);
    for (const b of allBasis) {
        const sp = stabResult.probabilities[b] ?? 0;
        const svp = svResult.probabilities[b] ?? 0;
        assert.ok(Math.abs(sp - svp) < 0.05, `P(${b}): stabilizer=${sp.toFixed(4)}, state-vector=${svp.toFixed(4)}`);
    }
});

test("StabilizerSimulator: Bell state measurement still correct after B6 fix", async () => {
    const sim = new StabilizerSimulator({ seed: 42, maxQubits: 5, maxOperations: 10000, maxShots: 1000 });
    const result = await sim.runIR({
        qubits: 2,
        operations: [
            { opcode: "h", targets: [0], params: [], controls: [] },
            { opcode: "cx", targets: [1], params: [], controls: [0] },
            { opcode: "measure", targets: [0], params: [], controls: [] },
            { opcode: "measure", targets: [1], params: [], controls: [] },
        ],
        classicalBits: 2,
    }, 1000);
    // Bell state: P(00) ≈ 0.5, P(11) ≈ 0.5, others ≈ 0
    assert.ok(Math.abs(result.probabilities["00"] - 0.5) < 0.05, `P(00) = ${result.probabilities["00"]}`);
    assert.ok(Math.abs(result.probabilities["11"] - 0.5) < 0.05, `P(11) = ${result.probabilities["11"]}`);
    assert.ok((result.probabilities["01"] ?? 0) < 0.05, `P(01) = ${result.probabilities["01"]}`);
    assert.ok((result.probabilities["10"] ?? 0) < 0.05, `P(10) = ${result.probabilities["10"]}`);
    assert.equal(result.counts["00"] + result.counts["11"], 1000, "All shots should be 00 or 11");
});

test("StabilizerSimulator: GHZ state measurement still correct after B6 fix", async () => {
    const sim = new StabilizerSimulator({ seed: 42, maxQubits: 5, maxOperations: 10000, maxShots: 1000 });
    const operations = [
        { opcode: "h", targets: [0], params: [], controls: [] },
    ];
    for (let i = 1; i < 3; i++) {
        operations.push({ opcode: "cx", targets: [i], params: [], controls: [i - 1] });
    }
    for (let i = 0; i < 3; i++) {
        operations.push({ opcode: "measure", targets: [i], params: [], controls: [] });
    }
    const result = await sim.runIR({ qubits: 3, operations, classicalBits: 3 }, 1000);
    // GHZ state: P(000) ≈ 0.5, P(111) ≈ 0.5, others ≈ 0
    assert.ok(Math.abs(result.probabilities["000"] - 0.5) < 0.05, `P(000) = ${result.probabilities["000"]}`);
    assert.ok(Math.abs(result.probabilities["111"] - 0.5) < 0.05, `P(111) = ${result.probabilities["111"]}`);
    assert.equal(result.counts["000"] + result.counts["111"], 1000, "All shots should be 000 or 111");
});
