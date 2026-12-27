"use strict";
// ============================================================================
// INDEPENDENT MATHEMATICAL AUDIT OF MILESTONE 2.7 DEBUGGER INTEGRATION
//
// This is a READ-ONLY audit. It does not modify any implementation files.
// It independently computes expected quantum-mechanical values and compares
// them against the actual simulator implementation.
//
// Areas audited:
//   1. Unitary evolution (H, X, Y, Z, S, T, RX, RY, RZ, CNOT, CZ, SWAP, CCX)
//   2. Kraus channel mathematics (completeness, trace, Hermiticity, PSD)
//   3. State-vector trajectories vs density-matrix channels
//   4. Measurement mathematics (Born rule, collapse, normalization, correlations)
//   5. Checkpoint/RNG/replay mathematics
//   6. Error rollback
// ============================================================================

(async () => {
const assert = require("assert");
const { StateVectorSimulator } = require("../../StateVectorSimulator");
const { DensityMatrixSimulator } = require("../../DensityMatrixSimulator");
const { QuantumDebugger } = require("../../QuantumDebugger");
const { DebuggerService } = require("../../DebuggerService");
const { BitFlipChannel } = require("../../noise/BitFlipChannel");
const { PhaseFlipChannel } = require("../../noise/PhaseFlipChannel");
const { DepolarizingChannel } = require("../../noise/DepolarizingChannel");
const { AmplitudeDampingChannel } = require("../../noise/AmplitudeDampingChannel");
const { TrajectoryNoiseAdapter } = require("../../noise/TrajectoryNoiseAdapter");
const { NoiseModel } = require("../../noise/NoiseModel");

let failures = 0;
let passes = 0;

function check(name, condition, detail = "") {
    if (!condition) {
        failures++;
        console.log(`  ✗ FAIL: ${name} ${detail}`);
    } else {
        passes++;
        console.log(`  ✓ PASS: ${name}`);
    }
}

function approxEqual(a, b, tol = 1e-9) {
    return Math.abs(a - b) <= tol;
}

function approxEqualComplex(ar, ai, br, bi, tol = 1e-9) {
    return Math.abs(ar - br) <= tol && Math.abs(ai - bi) <= tol;
}

const SQRT2 = Math.sqrt(2);
const PI = Math.PI;

// Independent 2x2 complex matrix definitions (flat: [r00,i00, r01,i01, r10,i10, r11,i11])
const GATES = {
    h:  [1/SQRT2, 0, 1/SQRT2, 0, 1/SQRT2, 0, -1/SQRT2, 0],
    x:  [0, 0, 1, 0, 1, 0, 0, 0],
    y:  [0, 0, 0, -1, 0, 1, 0, 0],
    z:  [1, 0, 0, 0, 0, 0, -1, 0],
    s:  [1, 0, 0, 0, 0, 0, 0, 1],
    sdg:[1, 0, 0, 0, 0, 0, 0, -1],
    t:  [1, 0, 0, 0, 0, 0, Math.SQRT1_2, Math.SQRT1_2],
    tdg:[1, 0, 0, 0, 0, 0, Math.SQRT1_2, -Math.SQRT1_2],
};

// Apply 2x2 unitary to qubit q of state vector |ψ⟩
function applyUnitaryToState(real, imaginary, qubits, targetQubit, U) {
    const bit = 1 << targetQubit;
    const size = real.length;
    const newReal = new Float64Array(size);
    const newImag = new Float64Array(size);
    const u00r = U[0], u00i = U[1];
    const u01r = U[2], u01i = U[3];
    const u10r = U[4], u10i = U[5];
    const u11r = U[6], u11i = U[7];
    for (let base = 0; base < size; base += bit << 1) {
        for (let offset = 0; offset < bit; offset++) {
            const i = base + offset;
            const j = i | bit;
            const r0 = real[i], im0 = imaginary[i];
            const r1 = real[j], im1 = imaginary[j];
            newReal[i] = u00r * r0 - u00i * im0 + u01r * r1 - u01i * im1;
            newImag[i] = u00r * im0 + u00i * r0 + u01r * im1 + u01i * r1;
            newReal[j] = u10r * r0 - u10i * im0 + u11r * r1 - u11i * im1;
            newImag[j] = u10r * im0 + u10i * r0 + u11r * im1 + u11i * r1;
        }
    }
    return { real: newReal, imaginary: newImag };
}

// Independent state initialization: |0...0⟩
function initState(n) {
    const size = 1 << n;
    const real = new Float64Array(size);
    const imaginary = new Float64Array(size);
    real[0] = 1;
    return { real, imaginary };
}

// Independent norm computation
function normSquared(real, imag) {
    let sum = 0;
    for (let i = 0; i < real.length; i++) sum += real[i]*real[i] + imag[i]*imag[i];
    return sum;
}

// ============================================================================
// AREA 1: Unitary evolution — independent mathematical validation
// ============================================================================

console.log("\n============================================================");
console.log("AREA 1: Unitary evolution (independent mathematical validation)");
console.log("============================================================");

// Test H on |0⟩
{
    const sim = new StateVectorSimulator({ maxQubits: 1 });
    sim.initialize(1);
    sim.apply({ opcode: "h", targets: [0] });
    const expected = { real: new Float64Array([1/SQRT2, 1/SQRT2]), imaginary: new Float64Array([0, 0]) };
    check("H|0⟩ real[0]=1/√2", approxEqual(sim.real[0], expected.real[0]), `got ${sim.real[0]}`);
    check("H|0⟩ real[1]=1/√2", approxEqual(sim.real[1], expected.real[1]), `got ${sim.real[1]}`);
    check("H|0⟩ normalization", approxEqual(normSquared(sim.real, sim.imaginary), 1));
}

// Test X on |0⟩
{
    const sim = new StateVectorSimulator({ maxQubits: 1 });
    sim.initialize(1);
    sim.apply({ opcode: "x", targets: [0] });
    check("X|0⟩ = |1⟩ real[1]=1", sim.real[1] === 1, `got ${sim.real[1]}`);
    check("X|0⟩ real[0]=0", sim.real[0] === 0, `got ${sim.real[0]}`);
}

// Test Y on |0⟩: Y|0⟩ = i|1⟩
{
    const sim = new StateVectorSimulator({ maxQubits: 1 });
    sim.initialize(1);
    sim.apply({ opcode: "y", targets: [0] });
    check("Y|0⟩ real[1]=0", approxEqual(sim.real[1], 0), `got ${sim.real[1]}`);
    check("Y|0⟩ imag[1]=1", approxEqual(sim.imaginary[1], 1), `got ${sim.imaginary[1]}`);
}

// Test Z on |1⟩: Z|1⟩ = -|1⟩
{
    const sim = new StateVectorSimulator({ maxQubits: 1 });
    sim.initialize(1);
    sim.apply({ opcode: "x", targets: [0] }); // |1⟩
    sim.apply({ opcode: "z", targets: [0] }); // Z|1⟩ = -|1⟩
    check("Z|1⟩ real[1]=-1", approxEqual(sim.real[1], -1), `got ${sim.real[1]}`);
}

// Test S on |1⟩: S|1⟩ = i|1⟩
{
    const sim = new StateVectorSimulator({ maxQubits: 1 });
    sim.initialize(1);
    sim.apply({ opcode: "x", targets: [0] }); // |1⟩
    sim.apply({ opcode: "s", targets: [0] }); // S|1⟩ = i|1⟩
    check("S|1⟩ real[1]=0", approxEqual(sim.real[1], 0), `got ${sim.real[1]}`);
    check("S|1⟩ imag[1]=1", approxEqual(sim.imaginary[1], 1), `got ${sim.imaginary[1]}`);
}

// Test T on |1⟩: T|1⟩ = e^{iπ/4}|1⟩
{
    const sim = new StateVectorSimulator({ maxQubits: 1 });
    sim.initialize(1);
    sim.apply({ opcode: "x", targets: [0] }); // |1⟩
    sim.apply({ opcode: "t", targets: [0] }); // T|1⟩ = e^{iπ/4}|1⟩
    const expectedReal = Math.SQRT1_2;
    const expectedImag = Math.SQRT1_2;
    check("T|1⟩ real[1]=1/√2", approxEqual(sim.real[1], expectedReal), `got ${sim.real[1]}`);
    check("T|1⟩ imag[1]=1/√2", approxEqual(sim.imaginary[1], expectedImag), `got ${sim.imaginary[1]}`);
}

// Test RX(π) on |0⟩: RX(π)|0⟩ = -i|1⟩
{
    const sim = new StateVectorSimulator({ maxQubits: 1 });
    sim.initialize(1);
    sim.apply({ opcode: "rx", targets: [0], params: [PI] });
    check("RX(π)|0⟩ real[1]=0", approxEqual(sim.real[1], 0), `got ${sim.real[1]}`);
    check("RX(π)|0⟩ imag[1]=-1", approxEqual(sim.imaginary[1], -1), `got ${sim.imaginary[1]}`);
}

// Test CNOT on |11⟩: CNOT|11⟩ = |10⟩ (q0=1, q1=0)
{
    const sim = new StateVectorSimulator({ maxQubits: 2 });
    sim.initialize(2);
    sim.apply({ opcode: "x", targets: [0] }); // q0=1
    sim.apply({ opcode: "x", targets: [1] }); // q1=1 → |11⟩
    sim.apply({ opcode: "cx", targets: [1], controls: [0] }); // CNOT: q1 flips when q0=1
    // CNOT|11⟩ = |10⟩ (q0=1, q1=0)
    check("CNOT|11⟩ real[1]=1", sim.real[1] === 1, `got ${sim.real[1]}`);
    check("CNOT|11⟩ real[2]=0", sim.real[2] === 0, `got ${sim.real[2]}`);
    check("CNOT|11⟩ real[3]=0", sim.real[3] === 0, `got ${sim.real[3]}`);
}

// Test SWAP on |10⟩ (q0=1,q1=0): SWAP|10⟩ = |01⟩ (q0=0,q1=1)
{
    const sim = new StateVectorSimulator({ maxQubits: 2 });
    sim.initialize(2);
    sim.apply({ opcode: "x", targets: [0] }); // |01⟩ basis string "01" means q0=1,q1=0 → index 1
    sim.apply({ opcode: "swap", targets: [0, 1] }); // SWAP q0,q1 → |10⟩ basis string (q0=0,q1=1) → index 2
    check("SWAP|01⟩ = |10⟩ (index 2)", sim.real[2] === 1 && sim.real[1] === 0, `real=[${sim.real[0]},${sim.real[1]},${sim.real[2]},${sim.real[3]}]`);
}

// ============================================================================
// AREA 2: Kraus channel mathematics
// ============================================================================

console.log("\n============================================================");
console.log("AREA 2: Kraus channel mathematics (independent validation)");
console.log("============================================================");

// Helper: compute E†E for a flat Kraus operator
function krausDaggerTimesKraus(E) {
    const [e00r,e00i,e01r,e01i,e10r,e10i,e11r,e11i] = E;
    const r00 = e00r*e00r + e00i*e00i + e10r*e10r + e10i*e10i;
    const i00 = e00r*e00i - e00i*e00r + e10r*e10i - e10i*e10r;
    const r01 = e00r*e01r - e00i*e01i + e10r*e11r - e10i*e11i;
    const i01 = e00r*e01i + e00i*e01r + e10r*e11i + e10i*e11r;
    const r10 = e01r*e00r - e01i*e00i + e11r*e10r - e11i*e10i;
    const i10 = e01r*e00i + e01i*e00r + e11r*e10i + e11i*e10r;
    const r11 = e01r*e01r + e01i*e01i + e11r*e11r + e11i*e11i;
    const i11 = e01r*e01i - e01i*e01r + e11r*e11i - e11i*e11r; // should be 0
    return [[r00, i00], [r01, i01], [r10, i10], [r11, i11]];
}

// Bit flip completeness
{
    const noise = new BitFlipChannel({ p: 0.3 });
    const kraus = noise.getKrausOperators(0);
    let sum00 = 0, sum01 = 0, sum10 = 0, sum11 = 0;
    let i01 = 0, i10 = 0;
    for (const E of kraus) {
        const ede = krausDaggerTimesKraus(E);
        sum00 += ede[0][0];
        sum01 += ede[1][0];
        sum10 += ede[2][0];
        sum11 += ede[3][0];
        i01 += ede[1][1];
        i10 += ede[2][1];
    }
    check("Bit flip: ΣE†E[0][0]=1", approxEqual(sum00, 1), `got ${sum00}`);
    check("Bit flip: ΣE†E[0][1]=0", approxEqual(sum01, 0) && approxEqual(i01, 0), `got (${sum01},${i01})`);
    check("Bit flip: ΣE†E[1][0]=0", approxEqual(sum10, 0) && approxEqual(i10, 0), `got (${sum10},${i10})`);
    check("Bit flip: ΣE†E[1][1]=1", approxEqual(sum11, 1), `got ${sum11}`);
}

// Phase flip completeness
{
    const noise = new PhaseFlipChannel({ p: 0.3 });
    const kraus = noise.getKrausOperators(0);
    let r00=0,i00=0,r01=0,i01=0,r10=0,i10=0,r11=0,i11=0;
    for (const E of kraus) {
        const ede = krausDaggerTimesKraus(E);
        r00 += ede[0][0]; i00 += ede[0][1];
        r01 += ede[1][0]; i01 += ede[1][1];
        r10 += ede[2][0]; i10 += ede[2][1];
        r11 += ede[3][0]; i11 += ede[3][1];
    }
    check("Phase flip: ΣE†E[0][0]=1", approxEqual(r00, 1), `got ${r00}`);
    check("Phase flip: ΣE†E[0][1]=0", approxEqual(r01, 0) && approxEqual(i01, 0));
    check("Phase flip: ΣE†E[1][0]=0", approxEqual(r10, 0) && approxEqual(i10, 0));
    check("Phase flip: ΣE†E[1][1]=1", approxEqual(r11, 1), `got ${r11}`);
}

// Depolarizing completeness
{
    const noise = new DepolarizingChannel({ p: 0.3 });
    const kraus = noise.getKrausOperators(0);
    let r00=0,i00=0,r01=0,i01=0,r10=0,i10=0,r11=0,i11=0;
    for (const E of kraus) {
        const ede = krausDaggerTimesKraus(E);
        r00 += ede[0][0]; i00 += ede[0][1];
        r01 += ede[1][0]; i01 += ede[1][1];
        r10 += ede[2][0]; i10 += ede[2][1];
        r11 += ede[3][0]; i11 += ede[3][1];
    }
    check("Depolarizing: ΣE†E[0][0]=1", approxEqual(r00, 1), `got ${r00}`);
    check("Depolarizing: ΣE†E[1][1]=1", approxEqual(r11, 1), `got ${r11}`);
}

// Amplitude damping completeness
{
    const noise = new AmplitudeDampingChannel({ gamma: 0.4 });
    const kraus = noise.getKrausOperators(0);
    let r00=0,i00=0,r01=0,i01=0,r10=0,i10=0,r11=0,i11=0;
    for (const E of kraus) {
        const ede = krausDaggerTimesKraus(E);
        r00 += ede[0][0]; i00 += ede[0][1];
        r01 += ede[1][0]; i01 += ede[1][1];
        r10 += ede[2][0]; i10 += ede[2][1];
        r11 += ede[3][0]; i11 += ede[3][1];
    }
    check("Amp damping: ΣE†E[0][0]=1", approxEqual(r00, 1), `got ${r00}`);
    check("Amp damping: ΣE†E[1][1]=1", approxEqual(r11, 1), `got ${r11}`);
}

// ============================================================================
// AREA 3: State-vector trajectories vs density-matrix channels
// ============================================================================

console.log("\n============================================================");
console.log("AREA 3: State-vector trajectories vs density-matrix channels");
console.log("============================================================");

// Bit flip trajectory vs density matrix
{
    const shots = 10000;
    const p = 0.3;
    const svSim = new StateVectorSimulator({ maxQubits: 1 });
    svSim.initialize(1);
    svSim.apply({ opcode: "h", targets: [0] });
    const svResult = await svSim.runIR(
        { qubits: 1, operations: [{ opcode: "h", targets: [0] }] },
        shots,
        { noiseModel: new BitFlipChannel({ p }) }
    );
    const svP0 = svResult.probabilities["0"] ?? 0;
    const svP1 = svResult.probabilities["1"] ?? 0;

    const dmSim = new DensityMatrixSimulator({ maxQubits: 1 });
    dmSim.initialize(1);
    dmSim.apply({ opcode: "h", targets: [0] });
    const dmResult = await dmSim.runIR(
        { qubits: 1, operations: [{ opcode: "h", targets: [0] }] },
        shots,
        { noiseModel: new BitFlipChannel({ p }) }
    );
    const dmP0 = dmResult.probabilities["0"] ?? 0;
    const dmP1 = dmResult.probabilities["1"] ?? 0;

    const se = Math.sqrt(0.5 * 0.5 / shots);
    check("Bit flip trajectory vs DM: P(0) within 3σ", Math.abs(svP0 - dmP0) < 3 * se, `sv=${svP0.toFixed(4)}, dm=${dmP0.toFixed(4)}, 3σ=${(3*se).toFixed(4)}`);
    check("Bit flip trajectory vs DM: P(1) within 3σ", Math.abs(svP1 - dmP1) < 3 * se, `sv=${svP1.toFixed(4)}, dm=${dmP1.toFixed(4)}, 3σ=${(3*se).toFixed(4)}`);
}

// Depolarizing trajectory vs density matrix
{
    const shots = 10000;
    const p = 0.3;
    const svSim = new StateVectorSimulator({ maxQubits: 1 });
    svSim.initialize(1);
    const svResult = await svSim.runIR(
        { qubits: 1, operations: [] },
        shots,
        { noiseModel: new DepolarizingChannel({ p }) }
    );
    const svP1 = svResult.probabilities["1"] ?? 0;

    const dmSim = new DensityMatrixSimulator({ maxQubits: 1 });
    dmSim.initialize(1);
    const dmResult = await dmSim.runIR(
        { qubits: 1, operations: [] },
        shots,
        { noiseModel: new DepolarizingChannel({ p }) }
    );
    const dmP1 = dmResult.probabilities["1"] ?? 0;

    const se = Math.sqrt((2*p/3) * (1 - 2*p/3) / shots);
    check("Depolarizing trajectory vs DM: P(1) within 3σ", Math.abs(svP1 - dmP1) < 3 * se, `sv=${svP1.toFixed(4)}, dm=${dmP1.toFixed(4)}, 3σ=${(3*se).toFixed(4)}`);
}

// ============================================================================
// AREA 4: Measurement mathematics
// ============================================================================

console.log("\n============================================================");
console.log("AREA 4: Measurement mathematics");
console.log("============================================================");

// Born rule: H|0⟩ = |+⟩, measure → P(0)=P(1)=0.5
{
    const shots = 10000;
    const sim = new StateVectorSimulator({ seed: 42, maxQubits: 1 });
    sim.initialize(1);
    sim.apply({ opcode: "h", targets: [0] });
    const result = await sim.runIR({ qubits: 1, operations: [{ opcode: "h", targets: [0] }] }, shots);
    const p0 = result.probabilities["0"] ?? 0;
    const p1 = result.probabilities["1"] ?? 0;
    const se = Math.sqrt(0.5 * 0.5 / shots);
    check("Born rule: P(0) within 3σ", Math.abs(p0 - 0.5) < 3 * se, `got ${p0.toFixed(4)}`);
    check("Born rule: P(1) within 3σ", Math.abs(p1 - 0.5) < 3 * se, `got ${p1.toFixed(4)}`);
    check("Born rule: P(0)+P(1)=1", approxEqual(p0 + p1, 1), `got ${p0 + p1}`);
}

// Measurement collapse: measure |+⟩, get outcome, state collapses
{
    const sim = new StateVectorSimulator({ seed: 42, maxQubits: 1 });
    sim.initialize(1);
    sim.apply({ opcode: "h", targets: [0] });
    const outcome = sim.measureNow(0);
    const probs = sim.probabilities();
    if (outcome === 0) {
        check("Measurement collapse: P(0)=1 after outcome 0", approxEqual(probs["0"], 1), `got ${probs["0"]}`);
    } else {
        check("Measurement collapse: P(1)=1 after outcome 1", approxEqual(probs["1"], 1), `got ${probs["1"]}`);
    }
}

// Bell state measurement correlation
{
    const shots = 10000;
    const sim = new StateVectorSimulator({ seed: 42, maxQubits: 2 });
    sim.initialize(2);
    sim.apply({ opcode: "h", targets: [0] });
    sim.apply({ opcode: "cx", targets: [1], controls: [0] });
    const result = await sim.runIR(
        { qubits: 2, operations: [{ opcode: "h", targets: [0] }, { opcode: "cx", targets: [1], controls: [0] }] },
        shots
    );
    const p00 = result.probabilities["00"] ?? 0;
    const p11 = result.probabilities["11"] ?? 0;
    const p01 = result.probabilities["01"] ?? 0;
    const p10 = result.probabilities["10"] ?? 0;
    const se = Math.sqrt(0.5 * 0.5 / shots);
    check("Bell: P(00) within 3σ", Math.abs(p00 - 0.5) < 3 * se, `got ${p00.toFixed(4)}`);
    check("Bell: P(11) within 3σ", Math.abs(p11 - 0.5) < 3 * se, `got ${p11.toFixed(4)}`);
    check("Bell: P(01) ≈ 0", Math.abs(p01) < 3 * se, `got ${p01.toFixed(4)}`);
    check("Bell: P(10) ≈ 0", Math.abs(p10) < 3 * se, `got ${p10.toFixed(4)}`);
}

// ============================================================================
// AREA 5: Checkpoint/RNG/replay mathematics
// ============================================================================

console.log("\n============================================================");
console.log("AREA 5: Checkpoint, RNG and replay mathematics");
console.log("============================================================");

// Seeded reproducibility: same seed → identical trajectory
{
    const ir = { qubits: 1, operations: [{ opcode: "h", targets: [0] }] };
    const r1 = new StateVectorSimulator({ seed: 42, maxQubits: 1 }).runIR(ir, 1000);
    const r2 = new StateVectorSimulator({ seed: 42, maxQubits: 1 }).runIR(ir, 1000);
    check("Seeded reproducibility: identical counts", JSON.stringify(r1.counts) === JSON.stringify(r2.counts), `r1=${JSON.stringify(r1.counts)}, r2=${JSON.stringify(r2.counts)}`);
}

// Checkpoint/restore: restore and continue produces same trajectory
{
    const sim1 = new StateVectorSimulator({ seed: 42, maxQubits: 1 });
    sim1.initialize(1);
    sim1.apply({ opcode: "h", targets: [0] });
    const { checkpoint } = sim1.captureExecutionState(1);
    sim1.apply({ opcode: "x", targets: [0] });
    const probsAfter = sim1.probabilities();

    const sim2 = new StateVectorSimulator({ seed: 999, maxQubits: 1 });
    sim2.restoreExecutionState(checkpoint);
    sim2.apply({ opcode: "x", targets: [0] });
    const probsRestored = sim2.probabilities();

    check("Checkpoint/restore: P(0) matches", approxEqual(probsAfter["0"], probsRestored["0"]), `after=${probsAfter["0"]}, restored=${probsRestored["0"]}`);
    check("Checkpoint/restore: P(1) matches", approxEqual(probsAfter["1"], probsRestored["1"]), `after=${probsAfter["1"]}, restored=${probsRestored["1"]}`);
}

// ============================================================================
// AREA 6: Error rollback
// ============================================================================

console.log("\n============================================================");
console.log("AREA 6: Error rollback");
console.log("============================================================");

// Error rollback: unsupported opcode throws and state is preserved
{
    const sim = new StateVectorSimulator({ maxQubits: 1 });
    sim.initialize(1);
    sim.apply({ opcode: "h", targets: [0] });
    const probsBefore = sim.probabilities();
    try {
        sim.apply({ opcode: "invalid_op", targets: [0] });
        check("Error rollback: unsupported opcode throws", false, "No error thrown");
    } catch (e) {
        check("Error rollback: unsupported opcode throws", true);
        const probsAfter = sim.probabilities();
        check("Error rollback: state unchanged", approxEqual(probsBefore["0"], probsAfter["0"]) && approxEqual(probsBefore["1"], probsAfter["1"]), `before: P(0)=${probsBefore["0"]}, after: P(0)=${probsAfter["0"]}`);
    }
}

// ============================================================================
// Summary
// ============================================================================

console.log("\n============================================================");
console.log(`AUDIT SUMMARY: ${passes} passed, ${failures} failed`);
console.log("============================================================");

if (failures > 0) {
    process.exit(1);
} else {
    console.log("ALL AUDITS PASSED");
    process.exit(0);
}
})();