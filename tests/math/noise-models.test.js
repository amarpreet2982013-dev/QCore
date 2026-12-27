"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { DensityMatrixSimulator } = require("../../DensityMatrixSimulator");
const { StateVectorSimulator } = require("../../StateVectorSimulator");
const { BitFlipChannel } = require("../../noise/BitFlipChannel");
const { PhaseFlipChannel } = require("../../noise/PhaseFlipChannel");
const { DepolarizingChannel } = require("../../noise/DepolarizingChannel");
const { AmplitudeDampingChannel } = require("../../noise/AmplitudeDampingChannel");

// ---------------------------------------------------------------------------
// Helper: compute trace of density matrix
// ---------------------------------------------------------------------------
function trace(rhoReal, rhoImag, dim) {
    let tr = 0;
    for (let i = 0; i < dim; i++) {
        tr += rhoReal[i * dim + i];
    }
    return tr;
}

// ---------------------------------------------------------------------------
// Helper: compute purity Tr(rho^2)
// ---------------------------------------------------------------------------
function purity(rhoReal, rhoImag, dim) {
    let p = 0;
    for (let i = 0; i < dim; i++) {
        for (let j = 0; j < dim; j++) {
            const r = rhoReal[i * dim + j];
            const im = rhoImag[i * dim + j];
            p += r * r + im * im;
        }
    }
    return p;
}

// ---------------------------------------------------------------------------
// Helper: extract element from Kraus operator flat array
// Flat array: [r00,i00, r01,i01, r10,i10, r11,i11]
// ---------------------------------------------------------------------------
function K(E, row_q, col_q) {
    if (row_q === 0 && col_q === 0) return [E[0], E[1]];
    if (row_q === 0 && col_q === 1) return [E[2], E[3]];
    if (row_q === 1 && col_q === 0) return [E[4], E[5]];
    return [E[6], E[7]]; // row_q === 1 && col_q === 1
}

// ---------------------------------------------------------------------------
// Helper: check Hermiticity
// ---------------------------------------------------------------------------
function isHermitian(rhoReal, rhoImag, dim, tol = 1e-10) {
    for (let i = 0; i < dim; i++) {
        for (let j = i + 1; j < dim; j++) {
            const rij = rhoReal[i * dim + j];
            const iij = rhoImag[i * dim + j];
            const rji = rhoReal[j * dim + i];
            const iji = rhoImag[j * dim + i];
            if (Math.abs(rij - rji) > tol || Math.abs(iij + iji) > tol) {
                return false;
            }
        }
    }
    return true;
}

// ---------------------------------------------------------------------------
// Bit-flip channel tests
// ---------------------------------------------------------------------------
test("BitFlipChannel: p=0 leaves state unchanged", () => {
    const sim = new DensityMatrixSimulator(undefined, undefined, { maxQubits: 2 });
    sim.initialize(1);
    sim.apply({ opcode: "h", targets: [0] }); // |+⟩⟨+|
    const noise = new BitFlipChannel({ p: 0 });
    const result = noise.apply(sim.real, sim.imaginary, 1, [0]);
    // Should be unchanged
    for (let i = 0; i < 4; i++) {
        assert.ok(Math.abs(result.real[i] - sim.real[i]) < 1e-12);
        assert.ok(Math.abs(result.imag[i] - sim.imaginary[i]) < 1e-12);
    }
});

test("BitFlipChannel: p=1 applies X to |0⟩⟨0|", () => {
    const sim = new DensityMatrixSimulator(undefined, undefined, { maxQubits: 2 });
    sim.initialize(1); // |0⟩⟨0|
    const noise = new BitFlipChannel({ p: 1 });
    const result = noise.apply(sim.real, sim.imaginary, 1, [0]);
    // X|0⟩⟨0|X = |1⟩⟨1|, so ρ[1][1] = 1
    assert.ok(Math.abs(result.real[3] - 1) < 1e-12);
    assert.ok(Math.abs(result.real[0]) < 1e-12);
});

test("BitFlipChannel: p=1 applies X to |1⟩⟨1|", () => {
    const sim = new DensityMatrixSimulator(undefined, undefined, { maxQubits: 2 });
    sim.initialize(1);
    sim.apply({ opcode: "x", targets: [0] }); // |1⟩⟨1|
    const noise = new BitFlipChannel({ p: 1 });
    const result = noise.apply(sim.real, sim.imaginary, 1, [0]);
    // X|1⟩⟨1|X = |0⟩⟨0|, so ρ[0][0] = 1
    assert.ok(Math.abs(result.real[0] - 1) < 1e-12);
    assert.ok(Math.abs(result.real[3]) < 1e-12);
});

test("BitFlipChannel: p=0.5 on |0⟩⟨0| gives maximally mixed", () => {
    const sim = new DensityMatrixSimulator(undefined, undefined, { maxQubits: 2 });
    sim.initialize(1); // |0⟩⟨0|
    const noise = new BitFlipChannel({ p: 0.5 });
    const result = noise.apply(sim.real, sim.imaginary, 1, [0]);
    // p=0.5 bit-flip on |0⟩⟨0| gives 0.5|0⟩⟨0| + 0.5|1⟩⟨1| = I/2
    assert.ok(Math.abs(result.real[0] - 0.5) < 1e-10);
    assert.ok(Math.abs(result.real[3] - 0.5) < 1e-10);
    assert.ok(Math.abs(result.real[1]) < 1e-10);
    assert.ok(Math.abs(result.real[2]) < 1e-10);
});

test("BitFlipChannel: trace preserved", () => {
    const sim = new DensityMatrixSimulator(undefined, undefined, { maxQubits: 2 });
    sim.initialize(2);
    sim.apply({ opcode: "h", targets: [0] });
    sim.apply({ opcode: "cx", targets: [1], controls: [0] });
    const noise = new BitFlipChannel({ p: 0.3 });
    const result = noise.apply(sim.real, sim.imaginary, 2, [0]);
    const tr = trace(result.real, result.imag, 4);
    assert.ok(Math.abs(tr - 1) < 1e-10);
});

test("BitFlipChannel: Hermiticity preserved", () => {
    const sim = new DensityMatrixSimulator(undefined, undefined, { maxQubits: 2 });
    sim.initialize(2);
    sim.apply({ opcode: "h", targets: [0] });
    sim.apply({ opcode: "cx", targets: [1], controls: [0] });
    const noise = new BitFlipChannel({ p: 0.3 });
    const result = noise.apply(sim.real, sim.imaginary, 2, [0]);
    assert.ok(isHermitian(result.real, result.imag, 4));
});

// ---------------------------------------------------------------------------
// Phase-flip channel tests
// ---------------------------------------------------------------------------
test("PhaseFlipChannel: p=0 leaves state unchanged", () => {
    const sim = new DensityMatrixSimulator(undefined, undefined, { maxQubits: 2 });
    sim.initialize(1);
    sim.apply({ opcode: "h", targets: [0] });
    const noise = new PhaseFlipChannel({ p: 0 });
    const result = noise.apply(sim.real, sim.imaginary, 1, [0]);
    for (let i = 0; i < 4; i++) {
        assert.ok(Math.abs(result.real[i] - sim.real[i]) < 1e-12);
        assert.ok(Math.abs(result.imag[i] - sim.imaginary[i]) < 1e-12);
    }
});

test("PhaseFlipChannel: p=1 applies Z to |+⟩⟨+|", () => {
    const sim = new DensityMatrixSimulator(undefined, undefined, { maxQubits: 2 });
    sim.initialize(1);
    sim.apply({ opcode: "h", targets: [0] }); // |+⟩⟨+|
    const noise = new PhaseFlipChannel({ p: 1 });
    const result = noise.apply(sim.real, sim.imaginary, 1, [0]);
    // Z|+⟩⟨+|Z = |-⟩⟨-|, so ρ[0][1] = -0.5, ρ[1][0] = -0.5
    assert.ok(Math.abs(result.real[0] - 0.5) < 1e-12);
    assert.ok(Math.abs(result.real[1] - (-0.5)) < 1e-12);
    assert.ok(Math.abs(result.real[2] - (-0.5)) < 1e-12);
    assert.ok(Math.abs(result.real[3] - 0.5) < 1e-12);
});

test("PhaseFlipChannel: trace preserved", () => {
    const sim = new DensityMatrixSimulator(undefined, undefined, { maxQubits: 2 });
    sim.initialize(2);
    sim.apply({ opcode: "h", targets: [0] });
    sim.apply({ opcode: "cx", targets: [1], controls: [0] });
    const noise = new PhaseFlipChannel({ p: 0.3 });
    const result = noise.apply(sim.real, sim.imaginary, 2, [0]);
    const tr = trace(result.real, result.imag, 4);
    assert.ok(Math.abs(tr - 1) < 1e-10);
});

test("PhaseFlipChannel: Hermiticity preserved", () => {
    const sim = new DensityMatrixSimulator(undefined, undefined, { maxQubits: 2 });
    sim.initialize(2);
    sim.apply({ opcode: "h", targets: [0] });
    sim.apply({ opcode: "cx", targets: [1], controls: [0] });
    const noise = new PhaseFlipChannel({ p: 0.3 });
    const result = noise.apply(sim.real, sim.imaginary, 2, [0]);
    assert.ok(isHermitian(result.real, result.imag, 4));
});

// ---------------------------------------------------------------------------
// Depolarizing channel tests
// ---------------------------------------------------------------------------
test("DepolarizingChannel: p=0 leaves state unchanged", () => {
    const sim = new DensityMatrixSimulator(undefined, undefined, { maxQubits: 2 });
    sim.initialize(1);
    sim.apply({ opcode: "h", targets: [0] });
    const noise = new DepolarizingChannel({ p: 0 });
    const result = noise.apply(sim.real, sim.imaginary, 1, [0]);
    for (let i = 0; i < 4; i++) {
        assert.ok(Math.abs(result.real[i] - sim.real[i]) < 1e-12);
        assert.ok(Math.abs(result.imag[i] - sim.imaginary[i]) < 1e-12);
    }
});

test("DepolarizingChannel: p=0.75 gives maximally mixed I/2", () => {
    const sim = new DensityMatrixSimulator(undefined, undefined, { maxQubits: 2 });
    sim.initialize(1);
    sim.apply({ opcode: "h", targets: [0] }); // |+⟩⟨+|
    const noise = new DepolarizingChannel({ p: 0.75 });
    const result = noise.apply(sim.real, sim.imaginary, 1, [0]);
    // p=0.75 depolarizing gives I/2 = diag(0.5, 0.5)
    assert.ok(Math.abs(result.real[0] - 0.5) < 1e-10);
    assert.ok(Math.abs(result.real[3] - 0.5) < 1e-10);
    assert.ok(Math.abs(result.real[1]) < 1e-10);
    assert.ok(Math.abs(result.real[2]) < 1e-10);
});

test("DepolarizingChannel: p=1 gives correct Pauli-channel output on |+⟩⟨+|", () => {
    const sim = new DensityMatrixSimulator(undefined, undefined, { maxQubits: 2 });
    sim.initialize(1);
    sim.apply({ opcode: "h", targets: [0] }); // |+⟩⟨+|
    const noise = new DepolarizingChannel({ p: 1 });
    const result = noise.apply(sim.real, sim.imaginary, 1, [0]);
    // ρ' = (1/3)(ρ + XρX + YρY + ZρZ)
    // X|+⟩ = |+⟩, Y|+⟩ = i|-⟩, Z|+⟩ = |-⟩
    // ρ' = (1/3)([[0.5,0.5],[0.5,0.5]] + [[0.5,-0.5],[-0.5,0.5]] + [[0.5,-0.5],[-0.5,0.5]])
    //    = [[0.5, -1/6], [-1/6, 0.5]]
    assert.ok(Math.abs(result.real[0] - 0.5) < 1e-10);
    assert.ok(Math.abs(result.real[3] - 0.5) < 1e-10);
    assert.ok(Math.abs(result.real[1] - (-1 / 6)) < 1e-10, `ρ[0][1] = ${result.real[1]}`);
    assert.ok(Math.abs(result.real[2] - (-1 / 6)) < 1e-10, `ρ[1][0] = ${result.real[2]}`);
});

test("DepolarizingChannel: trace preserved", () => {
    const sim = new DensityMatrixSimulator(undefined, undefined, { maxQubits: 2 });
    sim.initialize(2);
    sim.apply({ opcode: "h", targets: [0] });
    sim.apply({ opcode: "cx", targets: [1], controls: [0] });
    const noise = new DepolarizingChannel({ p: 0.3 });
    const result = noise.apply(sim.real, sim.imaginary, 2, [0]);
    const tr = trace(result.real, result.imag, 4);
    assert.ok(Math.abs(tr - 1) < 1e-10);
});

test("DepolarizingChannel: Hermiticity preserved", () => {
    const sim = new DensityMatrixSimulator(undefined, undefined, { maxQubits: 2 });
    sim.initialize(2);
    sim.apply({ opcode: "h", targets: [0] });
    sim.apply({ opcode: "cx", targets: [1], controls: [0] });
    const noise = new DepolarizingChannel({ p: 0.3 });
    const result = noise.apply(sim.real, sim.imaginary, 2, [0]);
    assert.ok(isHermitian(result.real, result.imag, 4));
});

// ---------------------------------------------------------------------------
// Amplitude damping channel tests
// ---------------------------------------------------------------------------
test("AmplitudeDampingChannel: gamma=0 leaves state unchanged", () => {
    const sim = new DensityMatrixSimulator(undefined, undefined, { maxQubits: 2 });
    sim.initialize(1);
    sim.apply({ opcode: "h", targets: [0] });
    const noise = new AmplitudeDampingChannel({ gamma: 0 });
    const result = noise.apply(sim.real, sim.imaginary, 1, [0]);
    for (let i = 0; i < 4; i++) {
        assert.ok(Math.abs(result.real[i] - sim.real[i]) < 1e-12);
        assert.ok(Math.abs(result.imag[i] - sim.imaginary[i]) < 1e-12);
    }
});

test("AmplitudeDampingChannel: gamma=1 takes |1⟩ to |0⟩", () => {
    const sim = new DensityMatrixSimulator(undefined, undefined, { maxQubits: 2 });
    sim.initialize(1);
    sim.apply({ opcode: "x", targets: [0] }); // |1⟩⟨1|
    const noise = new AmplitudeDampingChannel({ gamma: 1 });
    const result = noise.apply(sim.real, sim.imaginary, 1, [0]);
    // γ=1: |1⟩⟨1| → |0⟩⟨0|
    assert.ok(Math.abs(result.real[0] - 1) < 1e-10);
    assert.ok(Math.abs(result.real[3]) < 1e-10);
});

test("AmplitudeDampingChannel: trace preserved", () => {
    const sim = new DensityMatrixSimulator(undefined, undefined, { maxQubits: 2 });
    sim.initialize(2);
    sim.apply({ opcode: "h", targets: [0] });
    sim.apply({ opcode: "cx", targets: [1], controls: [0] });
    const noise = new AmplitudeDampingChannel({ gamma: 0.3 });
    const result = noise.apply(sim.real, sim.imaginary, 2, [0]);
    const tr = trace(result.real, result.imag, 4);
    assert.ok(Math.abs(tr - 1) < 1e-10);
});

test("AmplitudeDampingChannel: Hermiticity preserved", () => {
    const sim = new DensityMatrixSimulator(undefined, undefined, { maxQubits: 2 });
    sim.initialize(2);
    sim.apply({ opcode: "h", targets: [0] });
    sim.apply({ opcode: "cx", targets: [1], controls: [0] });
    const noise = new AmplitudeDampingChannel({ gamma: 0.3 });
    const result = noise.apply(sim.real, sim.imaginary, 2, [0]);
    assert.ok(isHermitian(result.real, result.imag, 4));
});

// ---------------------------------------------------------------------------
// DensityMatrixSimulator integration tests
// ---------------------------------------------------------------------------
test("DensityMatrixSimulator.runIR with noiseModel: bit-flip applied after each gate", async () => {
    const sim = new DensityMatrixSimulator(undefined, undefined, { maxQubits: 2 });
    const noise = new BitFlipChannel({ p: 0.5 });
    const result = await sim.runIR({
        qubits: 1,
        operations: [{ opcode: "h", targets: [0] }],
    }, 1, { noiseModel: noise });
    // With p=0.5 bit-flip after H, |+⟩⟨+| becomes I/2
    assert.ok(Math.abs(result.probabilities["0"] - 0.5) < 1e-6);
    assert.ok(Math.abs(result.probabilities["1"] - 0.5) < 1e-6);
});

test("DensityMatrixSimulator.runIR with noiseModel: depolarizing p=0 is identity", async () => {
    const sim = new DensityMatrixSimulator(undefined, undefined, { maxQubits: 2 });
    const noise = new DepolarizingChannel({ p: 0 });
    const result = await sim.runIR({
        qubits: 1,
        operations: [{ opcode: "h", targets: [0] }],
    }, 1, { noiseModel: noise });
    // p=0 means no noise, so |+⟩⟨+| stays as is
    assert.ok(Math.abs(result.probabilities["0"] - 0.5) < 1e-10);
    assert.ok(Math.abs(result.probabilities["1"] - 0.5) < 1e-10);
});

test("DensityMatrixSimulator.runIR with noiseModel: per-gate specification", async () => {
    const sim = new DensityMatrixSimulator(undefined, undefined, { maxQubits: 1 });
    const bitFlip = new BitFlipChannel({ p: 0.5 });
    const result = await sim.runIR({
        qubits: 1,
        operations: [{ opcode: "x", targets: [0] }],
    }, 1, {
        noiseModel: [
            { gate: "x", noiseModel: bitFlip, qubits: [0] },
        ],
    });
    // After X on |0⟩: |1⟩⟨1|. After bit-flip p=0.5: 0.5|1⟩⟨1| + 0.5|0⟩⟨0| = I/2
    assert.ok(Math.abs(result.probabilities["0"] - 0.5) < 1e-6);
    assert.ok(Math.abs(result.probabilities["1"] - 0.5) < 1e-6);
});

// ---------------------------------------------------------------------------
// Reproducibility with seeded RNG
// ---------------------------------------------------------------------------
test("DensityMatrixSimulator with noise: same seed gives identical results", async () => {
    const sim1 = new DensityMatrixSimulator(undefined, undefined, { seed: 42, maxQubits: 2 });
    const sim2 = new DensityMatrixSimulator(undefined, undefined, { seed: 42, maxQubits: 2 });
    const noise = new BitFlipChannel({ p: 0.5 });
    const r1 = await sim1.runIR({
        qubits: 1,
        operations: [{ opcode: "h", targets: [0] }],
    }, 100, { noiseModel: noise });
    const r2 = await sim2.runIR({
        qubits: 1,
        operations: [{ opcode: "h", targets: [0] }],
    }, 100, { noiseModel: noise });
    assert.deepEqual(r1.counts, r2.counts);
    assert.deepEqual(r1.probabilities, r2.probabilities);
});

// ---------------------------------------------------------------------------
// NoiseModel class tests
// ---------------------------------------------------------------------------
test("NoiseModel subclasses: BitFlipChannel getId", () => {
    const noise = new BitFlipChannel({ p: 0.5 });
    assert.ok(noise.getId() === "bit-flip");
});

test("NoiseModel subclasses: PhaseFlipChannel getId", () => {
    const noise = new PhaseFlipChannel({ p: 0.5 });
    assert.ok(noise.getId() === "phase-flip");
});

test("NoiseModel subclasses: DepolarizingChannel getId", () => {
    const noise = new DepolarizingChannel({ p: 0.5 });
    assert.ok(noise.getId() === "depolarizing");
});

test("NoiseModel subclasses: AmplitudeDampingChannel getId", () => {
    const noise = new AmplitudeDampingChannel({ gamma: 0.5 });
    assert.ok(noise.getId() === "amplitude-damping");
});

test("NoiseModel: invalid parameters throw", () => {
    assert.throws(() => new BitFlipChannel({ p: -0.1 }), /\[0, 1]/);
    assert.throws(() => new BitFlipChannel({ p: 1.1 }), /\[0, 1]/);
    assert.throws(() => new PhaseFlipChannel({ p: -0.1 }), /\[0, 1]/);
    assert.throws(() => new DepolarizingChannel({ p: 1.1 }), /\[0, 1]/);
    assert.throws(() => new AmplitudeDampingChannel({ gamma: -0.1 }), /\[0, 1]/);
    assert.throws(() => new AmplitudeDampingChannel({ gamma: 1.1 }), /\[0, 1]/);
});

// ---------------------------------------------------------------------------
// Cross-engine: state-vector vs density-matrix with noise
// ---------------------------------------------------------------------------
test("Density-matrix noise matches state-vector stochastic for bit-flip p=0", async () => {
    const dv = new StateVectorSimulator({ maxQubits: 1, seed: 42 });
    const dvRes = await dv.runIR({
        qubits: 1,
        operations: [{ opcode: "h", targets: [0] }],
    }, 1000);

    const dm = new DensityMatrixSimulator(undefined, undefined, { maxQubits: 1, seed: 42 });
    const noise = new BitFlipChannel({ p: 0 });
    const dmRes = await dm.runIR({
        qubits: 1,
        operations: [{ opcode: "h", targets: [0] }],
    }, 1000, { noiseModel: noise });

    // p=0 means no noise, so both should give same probabilities
    assert.ok(Math.abs(dvRes.probabilities["0"] - dmRes.probabilities["0"]) < 1e-10);
    assert.ok(Math.abs(dvRes.probabilities["1"] - dmRes.probabilities["1"]) < 1e-10);
});

// ---------------------------------------------------------------------------
// NoiseModel: getDescription
// ---------------------------------------------------------------------------
test("NoiseModel: getDescription returns descriptive string", () => {
    const noise = new BitFlipChannel({ p: 0.5 });
    assert.ok(noise.getDescription().includes("Bit-flip"));
    assert.ok(noise.getDescription().includes("0.5"));
});

// ---------------------------------------------------------------------------
// Multi-qubit noise independence
// ---------------------------------------------------------------------------
test("BitFlipChannel: noise on qubit 0 does not affect qubit 1", () => {
    const sim = new DensityMatrixSimulator(undefined, undefined, { maxQubits: 2 });
    sim.initialize(2); // |00⟩⟨00| (index 0 = |00⟩)
    const noise = new BitFlipChannel({ p: 1 });
    const result = noise.apply(sim.real, sim.imaginary, 2, [0]);
    // Qubit 0 flipped to |1⟩, qubit 1 stays |0⟩: state is |01⟩⟨01|
    // Index of |01⟩ = 1 (binary 01, qubit 1 = 0, qubit 0 = 1)
    assert.ok(Math.abs(result.real[1 * 4 + 1] - 1) < 1e-12, `ρ[1][1] = ${result.real[1 * 4 + 1]}`);
    assert.ok(Math.abs(result.real[0]) < 1e-12, `ρ[0][0] = ${result.real[0]}`);
});

test("BitFlipChannel: noise on qubit 1 does not affect qubit 0", () => {
    const sim = new DensityMatrixSimulator(undefined, undefined, { maxQubits: 2 });
    sim.initialize(2); // |00⟩⟨00|
    const noise = new BitFlipChannel({ p: 1 });
    const result = noise.apply(sim.real, sim.imaginary, 2, [1]);
    // Qubit 1 flipped to |1⟩, qubit 0 stays |0⟩: state is |10⟩⟨10|
    // Index of |10⟩ = 2 (binary 10, qubit 1 = 1, qubit 0 = 0)
    assert.ok(Math.abs(result.real[2 * 4 + 2] - 1) < 1e-12, `ρ[2][2] = ${result.real[2 * 2 + 2]}`);
    assert.ok(Math.abs(result.real[0]) < 1e-12, `ρ[0][0] = ${result.real[0]}`);
});

test("PhaseFlipChannel: noise on one qubit of Bell state affects off-diagonal elements", () => {
    const sim = new DensityMatrixSimulator(undefined, undefined, { maxQubits: 2 });
    sim.initialize(2);
    sim.apply({ opcode: "h", targets: [0] });
    sim.apply({ opcode: "cx", targets: [1], controls: [0] });
    // Bell state: ρ[0][0] = 0.5, ρ[0][3] = 0.5, ρ[3][0] = 0.5, ρ[3][3] = 0.5
    const noise = new PhaseFlipChannel({ p: 1 });
    const result = noise.apply(sim.real, sim.imaginary, 2, [0]);
    // Z on qubit 0 flips sign of |1⟩ component: |00⟩→|00⟩, |11⟩→-|11⟩
    // So ρ[0][3] and ρ[3][0] should change sign to -0.5
    assert.ok(Math.abs(result.real[0] - 0.5) < 1e-12, `ρ[0][0] = ${result.real[0]}`);
    assert.ok(Math.abs(result.real[3] - (-0.5)) < 1e-12, `ρ[0][3] = ${result.real[3]}`);
    assert.ok(Math.abs(result.real[12] - (-0.5)) < 1e-12, `ρ[3][0] = ${result.real[12]}`);
    assert.ok(Math.abs(result.real[15] - 0.5) < 1e-12, `ρ[3][3] = ${result.real[15]}`);
});

test("AmplitudeDampingChannel: gamma=1 on |+⟩ gives |0⟩⟨0|", () => {
    const sim = new DensityMatrixSimulator(undefined, undefined, { maxQubits: 2 });
    sim.initialize(1);
    sim.apply({ opcode: "h", targets: [0] }); // |+⟩⟨+|
    const noise = new AmplitudeDampingChannel({ gamma: 1 });
    const result = noise.apply(sim.real, sim.imaginary, 1, [0]);
    // γ=1: |1⟩ component decays to |0⟩, so |+⟩⟨+| → |0⟩⟨0|
    assert.ok(Math.abs(result.real[0] - 1) < 1e-10, `ρ[0][0] = ${result.real[0]}`);
    assert.ok(Math.abs(result.real[3]) < 1e-10, `ρ[1][1] = ${result.real[3]}`);
    assert.ok(Math.abs(result.real[1]) < 1e-10, `ρ[0][1] = ${result.real[1]}`);
});

test("DensityMatrixSimulator.runIR with noiseModel: bit-flip on one qubit of Bell state", async () => {
    const sim = new DensityMatrixSimulator(undefined, undefined, { maxQubits: 2 });
    const noise = new BitFlipChannel({ p: 1 });
    const result = await sim.runIR({
        qubits: 2,
        operations: [
            { opcode: "h", targets: [0] },
            { opcode: "cx", targets: [1], controls: [0] },
        ],
    }, 1, { noiseModel: noise });
    // After H on q[0] then CX(0→1): Bell state |Φ+⟩ = (|00⟩+|11⟩)/√2
    // Then bit-flip p=1 on qubit 0: |00⟩→|10⟩, |11⟩→|01⟩
    // Final state: (|10⟩+|01⟩)/√2, so P(01)=0.5, P(10)=0.5, P(00)=0, P(11)=0
    assert.ok(Math.abs(result.probabilities["00"] ?? 0) < 1e-6);
    assert.ok(Math.abs(result.probabilities["11"] ?? 0) < 1e-6);
    assert.ok(Math.abs(result.probabilities["01"] - 0.5) < 1e-6);
    assert.ok(Math.abs(result.probabilities["10"] - 0.5) < 1e-6);
});

// ---------------------------------------------------------------------------
// Multi-qubit channel composition (tensor product)
// ---------------------------------------------------------------------------

/**
 * Helper: check that all diagonal elements are non-negative (necessary
 * condition for positive semidefiniteness).
 */
function hasNonNegativeDiagonal(rhoReal, dim, tol = 1e-10) {
    for (let i = 0; i < dim; i++) {
        if (rhoReal[i * dim + i] < -tol) {
            return false;
        }
    }
    return true;
}

test("BitFlipChannel: p=1 on both qubits applies X⊗X to |00⟩⟨00|", () => {
    const sim = new DensityMatrixSimulator(undefined, undefined, { maxQubits: 2 });
    sim.initialize(2); // |00⟩⟨00|
    const noise = new BitFlipChannel({ p: 1 });
    const result = noise.apply(sim.real, sim.imaginary, 2, [0, 1]);
    const dim = 4;
    // X⊗X|00⟩⟨00|X⊗X = |11⟩⟨11|, so ρ[3][3] = 1
    assert.ok(Math.abs(result.real[3 * dim + 3] - 1) < 1e-12, `ρ[3][3] = ${result.real[3 * dim + 3]}`);
    assert.ok(Math.abs(result.real[0]) < 1e-12, `ρ[0][0] = ${result.real[0]}`);
    assert.ok(Math.abs(result.real[1 * dim + 1]) < 1e-12, `ρ[1][1] = ${result.real[1 * dim + 1]}`);
    assert.ok(Math.abs(result.real[2 * dim + 2]) < 1e-12, `ρ[2][2] = ${result.real[2 * dim + 2]}`);
});

test("BitFlipChannel: p=0.5 on both qubits gives I/4 from |00⟩⟨00|", () => {
    const sim = new DensityMatrixSimulator(undefined, undefined, { maxQubits: 2 });
    sim.initialize(2); // |00⟩⟨00|
    const noise = new BitFlipChannel({ p: 0.5 });
    const result = noise.apply(sim.real, sim.imaginary, 2, [0, 1]);
    const dim = 4;
    // Independent bit-flip p=0.5 on each qubit → I/2 ⊗ I/2 = I/4
    for (let i = 0; i < dim; i++) {
        assert.ok(Math.abs(result.real[i * dim + i] - 0.25) < 1e-10, `ρ[${i}][${i}] = ${result.real[i * dim + i]}`);
    }
    // Off-diagonal elements should be 0
    assert.ok(Math.abs(result.real[0 * dim + 1]) < 1e-10);
    assert.ok(Math.abs(result.real[1 * dim + 0]) < 1e-10);
});

test("DepolarizingChannel: p=0.75 on both qubits gives I/4 from |00⟩⟨00|", () => {
    const sim = new DensityMatrixSimulator(undefined, undefined, { maxQubits: 2 });
    sim.initialize(2); // |00⟩⟨00|
    const noise = new DepolarizingChannel({ p: 0.75 });
    const result = noise.apply(sim.real, sim.imaginary, 2, [0, 1]);
    const dim = 4;
    // p=0.75 per qubit → I/2 per qubit → I/2 ⊗ I/2 = I/4
    for (let i = 0; i < dim; i++) {
        assert.ok(Math.abs(result.real[i * dim + i] - 0.25) < 1e-10, `ρ[${i}][${i}] = ${result.real[i * dim + i]}`);
    }
    // Off-diagonal elements should be 0
    assert.ok(Math.abs(result.real[0 * dim + 1]) < 1e-10);
    assert.ok(Math.abs(result.real[1 * dim + 0]) < 1e-10);
});

test("DepolarizingChannel: p=1 on both qubits gives correct two-qubit Pauli output from |00⟩⟨00|", () => {
    const sim = new DensityMatrixSimulator(undefined, undefined, { maxQubits: 2 });
    sim.initialize(2); // |00⟩⟨00|
    const noise = new DepolarizingChannel({ p: 1 });
    const result = noise.apply(sim.real, sim.imaginary, 2, [0, 1]);
    const dim = 4;
    // ρ' = (1/9) Σ_{P,Q ∈ {X,Y,Z}} (P|0⟩⟨0|P) ⊗ (Q|0⟩⟨0|Q)
    // X|0⟩⟨0|X = |1⟩⟨1|, Y|0⟩⟨0|Y = |1⟩⟨1|, Z|0⟩⟨0|Z = |0⟩⟨0|
    // → ρ' = (1/9)(|00⟩⟨00| + 2|01⟩⟨01| + 2|10⟩⟨10| + 4|11⟩⟨11|)
    assert.ok(Math.abs(result.real[0 * dim + 0] - 1 / 9) < 1e-10, `ρ[0][0] = ${result.real[0]}`);
    assert.ok(Math.abs(result.real[1 * dim + 1] - 2 / 9) < 1e-10, `ρ[1][1] = ${result.real[1 * dim + 1]}`);
    assert.ok(Math.abs(result.real[2 * dim + 2] - 2 / 9) < 1e-10, `ρ[2][2] = ${result.real[2 * dim + 2]}`);
    assert.ok(Math.abs(result.real[3 * dim + 3] - 4 / 9) < 1e-10, `ρ[3][3] = ${result.real[3 * dim + 3]}`);
    // Trace should be 1
    const tr = result.real[0] + result.real[5] + result.real[10] + result.real[15];
    assert.ok(Math.abs(tr - 1) < 1e-10, `Trace = ${tr}`);
});

test("PhaseFlipChannel: p=1 on both qubits of Bell state leaves it unchanged", () => {
    const sim = new DensityMatrixSimulator(undefined, undefined, { maxQubits: 2 });
    sim.initialize(2);
    sim.apply({ opcode: "h", targets: [0] });
    sim.apply({ opcode: "cx", targets: [1], controls: [0] });
    // Bell state |Φ+⟩ = (|00⟩+|11⟩)/√2; Z⊗Z|Φ+⟩ = |Φ+⟩ (stabilized)
    const noise = new PhaseFlipChannel({ p: 1 });
    const result = noise.apply(sim.real, sim.imaginary, 2, [0, 1]);
    const dim = 4;
    assert.ok(Math.abs(result.real[0 * dim + 0] - 0.5) < 1e-12, `ρ[0][0] = ${result.real[0]}`);
    assert.ok(Math.abs(result.real[0 * dim + 3] - 0.5) < 1e-12, `ρ[0][3] = ${result.real[3]}`);
    assert.ok(Math.abs(result.real[3 * dim + 0] - 0.5) < 1e-12, `ρ[3][0] = ${result.real[12]}`);
    assert.ok(Math.abs(result.real[3 * dim + 3] - 0.5) < 1e-12, `ρ[3][3] = ${result.real[15]}`);
});

test("Multi-qubit noise: trace preserved with multiple target qubits", () => {
    const sim = new DensityMatrixSimulator(undefined, undefined, { maxQubits: 2 });
    sim.initialize(2);
    sim.apply({ opcode: "h", targets: [0] });
    sim.apply({ opcode: "cx", targets: [1], controls: [0] });
    const noise = new DepolarizingChannel({ p: 0.3 });
    const result = noise.apply(sim.real, sim.imaginary, 2, [0, 1]);
    const tr = trace(result.real, result.imag, 4);
    assert.ok(Math.abs(tr - 1) < 1e-10, `Trace = ${tr}`);
});

test("Multi-qubit noise: Hermiticity preserved with multiple target qubits", () => {
    const sim = new DensityMatrixSimulator(undefined, undefined, { maxQubits: 2 });
    sim.initialize(2);
    sim.apply({ opcode: "h", targets: [0] });
    sim.apply({ opcode: "cx", targets: [1], controls: [0] });
    const noise = new DepolarizingChannel({ p: 0.3 });
    const result = noise.apply(sim.real, sim.imaginary, 2, [0, 1]);
    assert.ok(isHermitian(result.real, result.imag, 4));
});

test("Multi-qubit noise: non-negative diagonal (PSD necessary condition)", () => {
    const sim = new DensityMatrixSimulator(undefined, undefined, { maxQubits: 2 });
    sim.initialize(2);
    sim.apply({ opcode: "h", targets: [0] });
    sim.apply({ opcode: "cx", targets: [1], controls: [0] });
    const noise = new DepolarizingChannel({ p: 0.8 });
    const result = noise.apply(sim.real, sim.imaginary, 2, [0, 1]);
    assert.ok(hasNonNegativeDiagonal(result.real, 4), "Negative diagonal element found");
});

// ---------------------------------------------------------------------------
// Completeness relation: Σ Eₖ†Eₖ = I
// ---------------------------------------------------------------------------
test("BitFlipChannel: completeness relation Σ Eₖ†Eₖ = I", () => {
    const noise = new BitFlipChannel({ p: 0.3 });
    const ops = noise.getKrausOperators(0);
    assert.equal(ops.length, 2);

    // Compute Σ Eₖ†Eₖ for a 2x2 matrix
    // For E = [[a, b], [c, d]], E†E = [[|a|²+|c|², a*·b+c*·d], [b*·a+d*·c, |b|²+|d|²]]
    let sum00r = 0, sum00i = 0;
    let sum01r = 0, sum01i = 0;
    let sum10r = 0, sum10i = 0;
    let sum11r = 0, sum11i = 0;

    for (const E of ops) {
        const [e00r, e00i] = K(E, 0, 0);
        const [e01r, e01i] = K(E, 0, 1);
        const [e10r, e10i] = K(E, 1, 0);
        const [e11r, e11i] = K(E, 1, 1);

        // E†E[0][0] = conj(E[0][0])*E[0][0] + conj(E[1][0])*E[1][0] = |e00|² + |e10|²
        sum00r += e00r * e00r + e00i * e00i + e10r * e10r + e10i * e10i;
        // E†E[1][1] = conj(E[0][1])*E[0][1] + conj(E[1][1])*E[1][1] = |e01|² + |e11|²
        sum11r += e01r * e01r + e01i * e01i + e11r * e11r + e11i * e11i;
        // E†E[0][1] = conj(E[0][0])*E[0][1] + conj(E[1][0])*E[1][1]
        sum01r += e00r * e01r + e00i * e01i + e10r * e11r + e10i * e11i;
        sum01i += e00i * e01r - e00r * e01i + e10i * e11r - e10r * e11i;
        // E†E[1][0] = conj(E†E[0][1])
        sum10r = sum01r;
        sum10i = -sum01i;
    }

    assert.ok(Math.abs(sum00r - 1) < 1e-10, `Σ Eₖ†Eₖ[0][0] = ${sum00r}`);
    assert.ok(Math.abs(sum00i) < 1e-10, `Σ Eₖ†Eₖ[0][0] imag = ${sum00i}`);
    assert.ok(Math.abs(sum11r - 1) < 1e-10, `Σ Eₖ†Eₖ[1][1] = ${sum11r}`);
    assert.ok(Math.abs(sum11i) < 1e-10, `Σ Eₖ†Eₖ[1][1] imag = ${sum11i}`);
    assert.ok(Math.abs(sum01r) < 1e-10, `Σ Eₖ†Eₖ[0][1] real = ${sum01r}`);
    assert.ok(Math.abs(sum01i) < 1e-10, `Σ Eₖ†Eₖ[0][1] imag = ${sum01i}`);
    assert.ok(Math.abs(sum10r) < 1e-10, `Σ Eₖ†Eₖ[1][0] real = ${sum10r}`);
    assert.ok(Math.abs(sum10i) < 1e-10, `Σ Eₖ†Eₖ[1][0] imag = ${sum10i}`);
});

test("DepolarizingChannel: completeness relation Σ Eₖ†Eₖ = I", () => {
    const noise = new DepolarizingChannel({ p: 0.3 });
    const ops = noise.getKrausOperators(0);
    assert.equal(ops.length, 4);

    // Compute Σ Eₖ†Eₖ[0][0] and Σ Eₖ†Eₖ[1][1]
    let sum00 = 0, sum11 = 0;
    for (const E of ops) {
        const e00r = E[0], e00i = E[1];
        const e10r = E[4], e10i = E[5];
        const e01r = E[2], e01i = E[3];
        const e11r = E[6], e11i = E[7];
        sum00 += e00r * e00r + e00i * e00i + e10r * e10r + e10i * e10i;
        sum11 += e01r * e01r + e01i * e01i + e11r * e11r + e11i * e11i;
    }
    assert.ok(Math.abs(sum00 - 1) < 1e-10, `Σ Eₖ†Eₖ[0][0] = ${sum00}`);
    assert.ok(Math.abs(sum11 - 1) < 1e-10, `Σ Eₖ†Eₖ[1][1] = ${sum11}`);
});

test("PhaseFlipChannel: completeness relation Σ Eₖ†Eₖ = I", () => {
    const noise = new PhaseFlipChannel({ p: 0.3 });
    const ops = noise.getKrausOperators(0);
    assert.equal(ops.length, 2);

    let sum00r = 0, sum00i = 0;
    let sum01r = 0, sum01i = 0;
    let sum10r = 0, sum10i = 0;
    let sum11r = 0, sum11i = 0;

    for (const E of ops) {
        const [e00r, e00i] = K(E, 0, 0);
        const [e01r, e01i] = K(E, 0, 1);
        const [e10r, e10i] = K(E, 1, 0);
        const [e11r, e11i] = K(E, 1, 1);

        sum00r += e00r * e00r + e00i * e00i + e10r * e10r + e10i * e10i;
        sum11r += e01r * e01r + e01i * e01i + e11r * e11r + e11i * e11i;
        sum01r += e00r * e01r + e00i * e01i + e10r * e11r + e10i * e11i;
        sum01i += e00i * e01r - e00r * e01i + e10i * e11r - e10r * e11i;
        sum10r = sum01r;
        sum10i = -sum01i;
    }

    assert.ok(Math.abs(sum00r - 1) < 1e-10, `Σ Eₖ†Eₖ[0][0] = ${sum00r}`);
    assert.ok(Math.abs(sum00i) < 1e-10, `Σ Eₖ†Eₖ[0][0] imag = ${sum00i}`);
    assert.ok(Math.abs(sum11r - 1) < 1e-10, `Σ Eₖ†Eₖ[1][1] = ${sum11r}`);
    assert.ok(Math.abs(sum11i) < 1e-10, `Σ Eₖ†Eₖ[1][1] imag = ${sum11i}`);
    assert.ok(Math.abs(sum01r) < 1e-10, `Σ Eₖ†Eₖ[0][1] real = ${sum01r}`);
    assert.ok(Math.abs(sum01i) < 1e-10, `Σ Eₖ†Eₖ[0][1] imag = ${sum01i}`);
    assert.ok(Math.abs(sum10r) < 1e-10, `Σ Eₖ†Eₖ[1][0] real = ${sum10r}`);
    assert.ok(Math.abs(sum10i) < 1e-10, `Σ Eₖ†Eₖ[1][0] imag = ${sum10i}`);
});

test("AmplitudeDampingChannel: completeness relation Σ Eₖ†Eₖ = I", () => {
    const noise = new AmplitudeDampingChannel({ gamma: 0.3 });
    const ops = noise.getKrausOperators(0);
    assert.equal(ops.length, 2);

    let sum00r = 0, sum00i = 0;
    let sum01r = 0, sum01i = 0;
    let sum10r = 0, sum10i = 0;
    let sum11r = 0, sum11i = 0;

    for (const E of ops) {
        const [e00r, e00i] = K(E, 0, 0);
        const [e01r, e01i] = K(E, 0, 1);
        const [e10r, e10i] = K(E, 1, 0);
        const [e11r, e11i] = K(E, 1, 1);

        sum00r += e00r * e00r + e00i * e00i + e10r * e10r + e10i * e10i;
        sum11r += e01r * e01r + e01i * e01i + e11r * e11r + e11i * e11i;
        sum01r += e00r * e01r + e00i * e01i + e10r * e11r + e10i * e11i;
        sum01i += e00i * e01r - e00r * e01i + e10i * e11r - e10r * e11i;
        sum10r = sum01r;
        sum10i = -sum01i;
    }

    assert.ok(Math.abs(sum00r - 1) < 1e-10, `Σ Eₖ†Eₖ[0][0] = ${sum00r}`);
    assert.ok(Math.abs(sum00i) < 1e-10, `Σ Eₖ†Eₖ[0][0] imag = ${sum00i}`);
    assert.ok(Math.abs(sum11r - 1) < 1e-10, `Σ Eₖ†Eₖ[1][1] = ${sum11r}`);
    assert.ok(Math.abs(sum11i) < 1e-10, `Σ Eₖ†Eₖ[1][1] imag = ${sum11i}`);
    assert.ok(Math.abs(sum01r) < 1e-10, `Σ Eₖ†Eₖ[0][1] real = ${sum01r}`);
    assert.ok(Math.abs(sum01i) < 1e-10, `Σ Eₖ†Eₖ[0][1] imag = ${sum01i}`);
    assert.ok(Math.abs(sum10r) < 1e-10, `Σ Eₖ†Eₖ[1][0] real = ${sum10r}`);
    assert.ok(Math.abs(sum10i) < 1e-10, `Σ Eₖ†Eₖ[1][0] imag = ${sum10i}`);
});

// ---------------------------------------------------------------------------
// Noise configuration and targeting
// ---------------------------------------------------------------------------
test("DensityMatrixSimulator.runIR with noiseModel: per-qubit targeting", async () => {
    const sim = new DensityMatrixSimulator(undefined, undefined, { maxQubits: 2 });
    const bitFlip = new BitFlipChannel({ p: 1 });
    // Apply X to q[0], then bit-flip p=1 only on qubit 0
    const result = await sim.runIR({
        qubits: 2,
        operations: [
            { opcode: "x", targets: [0] }, // |00⟩ → |10⟩
        ],
    }, 1, {
        noiseModel: [
            { gate: "x", noiseModel: bitFlip, qubits: [0] },
        ],
    });
    // X|0⟩ = |1⟩, then bit-flip p=1 on q[0]: |1⟩ → |0⟩
    // So final state is |0⟩⟨0| on q[0], |0⟩⟨0| on q[1] → |00⟩⟨00|
    assert.ok(Math.abs(result.probabilities["00"] - 1) < 1e-6);
    assert.ok(Math.abs(result.probabilities["01"] ?? 0) < 1e-6);
    assert.ok(Math.abs(result.probabilities["10"] ?? 0) < 1e-6);
    assert.ok(Math.abs(result.probabilities["11"] ?? 0) < 1e-6);
});

test("DensityMatrixSimulator.runIR with noiseModel: noise on qubit 1 doesn't affect qubit 0", async () => {
    const sim = new DensityMatrixSimulator(undefined, undefined, { maxQubits: 2 });
    const bitFlip = new BitFlipChannel({ p: 1 });
    const result = await sim.runIR({
        qubits: 2,
        operations: [
            { opcode: "x", targets: [0] }, // |10⟩
        ],
    }, 1, {
        noiseModel: [
            { gate: "x", noiseModel: bitFlip, qubits: [1] },
        ],
    });
    // X on q[0]: |00⟩ → |10⟩. Bit-flip on q[1]: |10⟩ → |11⟩
    assert.ok(Math.abs(result.probabilities["10"] - 0) < 1e-6 || Math.abs(result.probabilities["11"] - 1) < 1e-6);
    // Actually bit-flip p=1 on q[1] of |10⟩ gives |11⟩
    assert.ok(Math.abs(result.probabilities["11"] - 1) < 1e-6);
});

test("DensityMatrixSimulator.runIR with noiseModel: multiple noise specifications", async () => {
    const sim = new DensityMatrixSimulator(undefined, undefined, { maxQubits: 2 });
    const bitFlip = new BitFlipChannel({ p: 1 });
    const phaseFlip = new PhaseFlipChannel({ p: 1 });
    const result = await sim.runIR({
        qubits: 1,
        operations: [
            { opcode: "h", targets: [0] },  // |0⟩ → |+⟩
            { opcode: "x", targets: [0] },  // |+⟩ → |+⟩ (X|+⟩ = |+⟩)
        ],
    }, 1, {
        noiseModel: [
            { gate: "h", noiseModel: bitFlip, qubits: [0] },
            { gate: "x", noiseModel: phaseFlip, qubits: [0] },
        ],
    });
    // After H: |+⟩. After bit-flip p=1: X|+⟩ = |+⟩. After X: X|+⟩ = |+⟩. After phase-flip p=1: Z|+⟩ = |-⟩.
    // So final state is |-⟩⟨-|: P(0) = 0.5, P(1) = 0.5, but with negative off-diagonal
    assert.ok(Math.abs(result.probabilities["0"] - 0.5) < 1e-6);
    assert.ok(Math.abs(result.probabilities["1"] - 0.5) < 1e-6);
});

test("DensityMatrixSimulator.runIR with noiseModel: invalid qubit index throws", async () => {
    const sim = new DensityMatrixSimulator(undefined, undefined, { maxQubits: 2 });
    const noise = new BitFlipChannel({ p: 0.5 });
    await assert.rejects(
        sim.runIR({
            qubits: 1,
            operations: [{ opcode: "h", targets: [0] }],
        }, 1, {
            noiseModel: [
                { gate: "h", noiseModel: noise, qubits: [5] }, // qubit 5 doesn't exist in 1-qubit system
            ],
        }),
        /out of range/
    );
});

test("DensityMatrixSimulator.runIR with noiseModel: invalid noise model spec throws", async () => {
    const sim = new DensityMatrixSimulator(undefined, undefined, { maxQubits: 1 });
    await assert.rejects(
        sim.runIR({
            qubits: 1,
            operations: [{ opcode: "h", targets: [0] }],
        }, 1, {
            noiseModel: "not-a-valid-spec",
        }),
        /noiseModel must be a NoiseModel instance or an array of noise model specs/
    );
});

test("DensityMatrixSimulator.runIR with noiseModel: invalid noise model instance throws", async () => {
    const sim = new DensityMatrixSimulator(undefined, undefined, { maxQubits: 1 });
    await assert.rejects(
        sim.runIR({
            qubits: 1,
            operations: [{ opcode: "h", targets: [0] }],
        }, 1, {
            noiseModel: [
                { gate: "h", noiseModel: "not-a-noise-model", qubits: [0] },
            ],
        }),
        /must be a NoiseModel instance/
    );
});
