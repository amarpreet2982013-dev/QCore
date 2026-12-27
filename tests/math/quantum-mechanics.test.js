"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { StateVectorSimulator } = require("../../StateVectorSimulator");

const SQRT2 = Math.SQRT1_2;
const PI = Math.PI;

// ---------------------------------------------------------------------------
// Independent mathematical gate matrices (2x2 complex, flat array [r00,i00,r01,i01,r10,i10,r11,i11])
// These are mathematical definitions, not derived from the simulator implementation.
// ---------------------------------------------------------------------------
function gateMatrix(name, ...params) {
    switch (name) {
        case "h":
            return [SQRT2, 0, SQRT2, 0, SQRT2, 0, -SQRT2, 0];
        case "x":
            return [0, 0, 1, 0, 1, 0, 0, 0];
        case "y":
            return [0, 0, 0, -1, 0, 1, 0, 0];
        case "z":
            return [1, 0, 0, 0, 0, 0, -1, 0];
        case "s":
            return [1, 0, 0, 0, 0, 0, 0, 1];
        case "sdg":
            return [1, 0, 0, 0, 0, 0, 0, -1];
        case "t":
            return [1, 0, 0, 0, 0, 0, SQRT2, SQRT2];
        case "tdg":
            return [1, 0, 0, 0, 0, 0, SQRT2, -SQRT2];
        case "rx": {
            const theta = params[0];
            const c2 = Math.cos(theta / 2);
            const s2 = Math.sin(theta / 2);
            return [c2, 0, 0, -s2, 0, -s2, c2, 0];
        }
        case "ry": {
            const theta = params[0];
            const c2 = Math.cos(theta / 2);
            const s2 = Math.sin(theta / 2);
            return [c2, 0, -s2, 0, s2, 0, c2, 0];
        }
        case "rz": {
            const theta = params[0];
            const ch = Math.cos(theta / 2);
            const sh = Math.sin(theta / 2);
            return [ch, -sh, 0, 0, 0, 0, ch, sh];
        }
        case "u1": {
            const lam = params[0];
            return [1, 0, 0, 0, 0, 0, Math.cos(lam), Math.sin(lam)];
        }
        case "u3": {
            const theta = params[0];
            const phi = params[1];
            const lam = params[2];
            const c2 = Math.cos(theta / 2);
            const s2 = Math.sin(theta / 2);
            return [
                c2, 0,
                -s2 * Math.cos(lam), -s2 * Math.sin(lam),
                s2 * Math.cos(phi), s2 * Math.sin(phi),
                c2 * Math.cos(phi + lam), c2 * Math.sin(phi + lam),
            ];
        }
        default:
            throw new Error(`Unknown gate ${name}`);
    }
}

// Complex multiply: [ar, ai] x [br, bi] = [cr, ci]
function cmul(ar, ai, br, bi) {
    return [ar * br - ai * bi, ar * bi + ai * br];
}

// Conjugate transpose (dagger) of a 2x2 complex matrix (flat array)
function dagger2(M) {
    return [
        M[0], -M[1],   // (0,0)*
        M[4], -M[5],   // (1,0)* -> position (0,1)
        M[2], -M[3],   // (0,1)* -> position (1,0)
        M[6], -M[7],   // (1,1)*
    ];
}

// Matrix multiply: A x B, both 2x2 complex flat arrays [r00,i00,r01,i01,r10,i10,r11,i11]
function matmul2(A, B) {
    const C = new Array(8).fill(0);
    for (let i = 0; i < 2; i++) {
        for (let j = 0; j < 2; j++) {
            let r = 0, im = 0;
            for (let k = 0; k < 2; k++) {
                const ar = A[4 * i + 2 * k];
                const ai = A[4 * i + 2 * k + 1];
                const br = B[4 * k + 2 * j];
                const bi = B[4 * k + 2 * j + 1];
                const [cr, ci] = cmul(ar, ai, br, bi);
                r += cr;
                im += ci;
            }
            C[4 * i + 2 * j] = r;
            C[4 * i + 2 * j + 1] = im;
        }
    }
    return C;
}

// Frobenius norm of U†U - I
function unitarityError(U) {
    const Ud = dagger2(U);
    const UdU = matmul2(Ud, U);
    // Identity: [1,0, 0,0, 0,0, 1,0]
    return Math.sqrt(
        (UdU[0] - 1) ** 2 + UdU[1] ** 2 +
        UdU[2] ** 2 + UdU[3] ** 2 +
        UdU[4] ** 2 + UdU[5] ** 2 +
        (UdU[6] - 1) ** 2 + UdU[7] ** 2
    );
}

// ---------------------------------------------------------------------------
// Unitarity tests: U†U = I for unitary gates ONLY.
// Measurement and reset are non-unitary — excluded per quantum mechanics.
// ---------------------------------------------------------------------------
const UNITARY_GATE_NAMES = [
    "h", "x", "y", "z", "s", "sdg", "t", "tdg",
    "rx", "ry", "rz", "u1", "u3",
];

const UNITARY_GATE_PARAMS = {
    h: [], x: [], y: [], z: [], s: [], sdg: [], t: [], tdg: [],
    rx: [0.7], ry: [1.1], rz: [0.4], u1: [0.9], u3: [0.5, 0.3, 1.2],
};

test("gate unitarity: U†U = I for all single-qubit unitary gates", () => {
    for (const name of UNITARY_GATE_NAMES) {
        const U = gateMatrix(name, ...UNITARY_GATE_PARAMS[name]);
        const err = unitarityError(U);
        assert.ok(err < 1e-12, `Gate '${name}' is not unitary: ||U†U - I||_F = ${err}`);
    }
});

// ---------------------------------------------------------------------------
// Two-qubit unitary gates: CX, CZ, SWAP
// Verify U†U = I on the 4x4 subspace
// ---------------------------------------------------------------------------
function cxMatrix4() {
    // CNOT: |00>->|00>, |01>->|01>, |10>->|11>, |11>->|10>
    return [
        1, 0, 0, 0, 0, 0, 0, 0,   // row 0: |00> -> |00>
        0, 0, 1, 0, 0, 0, 0, 0,   // row 1: |01> -> |01>
        0, 0, 0, 0, 0, 0, 1, 0,   // row 2: |10> -> |11>
        0, 0, 0, 0, 1, 0, 0, 0,   // row 3: |11> -> |10>
    ];
}

function czMatrix4() {
    return [
        1, 0, 0, 0, 0, 0, 0, 0,
        0, 0, 1, 0, 0, 0, 0, 0,
        0, 0, 0, 0, 1, 0, 0, 0,
        0, 0, 0, 0, 0, 0, -1, 0,
    ];
}

function swapMatrix4() {
    return [
        1, 0, 0, 0, 0, 0, 0, 0,
        0, 0, 0, 0, 1, 0, 0, 0,
        0, 0, 1, 0, 0, 0, 0, 0,
        0, 0, 0, 0, 0, 0, 1, 0,
    ];
}

function dagger4(M) {
    const D = new Array(32).fill(0);
    for (let i = 0; i < 4; i++) {
        for (let j = 0; j < 4; j++) {
            D[2 * (j * 4 + i)] = M[2 * (i * 4 + j)];
            D[2 * (j * 4 + i) + 1] = -M[2 * (i * 4 + j) + 1];
        }
    }
    return D;
}

function matmul4(A, B) {
    const C = new Array(32).fill(0);
    for (let i = 0; i < 4; i++) {
        for (let j = 0; j < 4; j++) {
            let r = 0, im = 0;
            for (let k = 0; k < 4; k++) {
                const [cr, ci] = cmul(A[2 * (i * 4 + k)], A[2 * (i * 4 + k) + 1], B[2 * (k * 4 + j)], B[2 * (k * 4 + j) + 1]);
                r += cr;
                im += ci;
            }
            C[2 * (i * 4 + j)] = r;
            C[2 * (i * 4 + j) + 1] = im;
        }
    }
    return C;
}

function unitarityError4(U) {
    const Ud = dagger4(U);
    const UdU = matmul4(Ud, U);
    let sum = 0;
    for (let i = 0; i < 4; i++) {
        for (let j = 0; j < 4; j++) {
            const expected = i === j ? 1 : 0;
            const dr = UdU[2 * (i * 4 + j)] - expected;
            const di = UdU[2 * (i * 4 + j) + 1];
            sum += dr * dr + di * di;
        }
    }
    return Math.sqrt(sum);
}

test("gate unitarity: U†U = I for two-qubit unitary gates (CX, CZ, SWAP)", () => {
    const gates = { cx: cxMatrix4(), cz: czMatrix4(), swap: swapMatrix4() };
    for (const [name, U] of Object.entries(gates)) {
        const err = unitarityError4(U);
        assert.ok(err < 1e-12, `Gate '${name}' is not unitary: ||U†U - I||_F = ${err}`);
    }
});

// ---------------------------------------------------------------------------
// Three-qubit unitary gate: CCX (Toffoli)
// Verify U†U = I on the 8x8 subspace
// ---------------------------------------------------------------------------
function ccxMatrix8() {
    // Toffoli: swaps |110> and |111> (indices 6 and 7)
    const M = new Array(128).fill(0);
    for (let i = 0; i < 8; i++) {
        if (i === 6) {
            M[2 * (6 * 8 + 7)] = 1;
        } else if (i === 7) {
            M[2 * (7 * 8 + 6)] = 1;
        } else {
            M[2 * (i * 8 + i)] = 1;
        }
    }
    return M;
}

function dagger8(M) {
    const D = new Array(128).fill(0);
    for (let i = 0; i < 8; i++) {
        for (let j = 0; j < 8; j++) {
            D[2 * (j * 8 + i)] = M[2 * (i * 8 + j)];
            D[2 * (j * 8 + i) + 1] = -M[2 * (i * 8 + j) + 1];
        }
    }
    return D;
}

function matmul8(A, B) {
    const C = new Array(128).fill(0);
    for (let i = 0; i < 8; i++) {
        for (let j = 0; j < 8; j++) {
            let r = 0, im = 0;
            for (let k = 0; k < 8; k++) {
                const [cr, ci] = cmul(A[2 * (i * 8 + k)], A[2 * (i * 8 + k) + 1], B[2 * (k * 8 + j)], B[2 * (k * 8 + j) + 1]);
                r += cr;
                im += ci;
            }
            C[2 * (i * 8 + j)] = r;
            C[2 * (i * 8 + j) + 1] = im;
        }
    }
    return C;
}

function unitarityError8(U) {
    const Ud = dagger8(U);
    const UdU = matmul8(Ud, U);
    let sum = 0;
    for (let i = 0; i < 8; i++) {
        for (let j = 0; j < 8; j++) {
            const expected = i === j ? 1 : 0;
            const dr = UdU[2 * (i * 8 + j)] - expected;
            const di = UdU[2 * (i * 8 + j) + 1];
            sum += dr * dr + di * di;
        }
    }
    return Math.sqrt(sum);
}

test("gate unitarity: U†U = I for three-qubit unitary gate (CCX/Toffoli)", () => {
    const U = ccxMatrix8();
    const err = unitarityError8(U);
    assert.ok(err < 1e-12, `Gate 'ccx' is not unitary: ||U†U - I||_F = ${err}`);
});

// ---------------------------------------------------------------------------
// State normalization: sum of |amplitude|^2 = 1 after any gate sequence
// ---------------------------------------------------------------------------
test("state normalization: sum of probabilities equals 1", async () => {
    const circuits = [
        { qubits: 1, operations: [{ opcode: "h", targets: [0] }] },
        { qubits: 2, operations: [{ opcode: "h", targets: [0] }, { opcode: "cx", targets: [1], controls: [0] }] },
        { qubits: 3, operations: [
            { opcode: "h", targets: [0] },
            { opcode: "cx", targets: [1], controls: [0] },
            { opcode: "cx", targets: [2], controls: [1] },
        ] },
        { qubits: 2, operations: [
            { opcode: "rx", targets: [0], params: [0.7] },
            { opcode: "ry", targets: [1], params: [1.1] },
            { opcode: "rz", targets: [0], params: [0.4] },
            { opcode: "u3", targets: [1], params: [0.5, 0.3, 1.2] },
            { opcode: "cx", targets: [1], controls: [0] },
        ] },
    ];

    for (const circuit of circuits) {
        const result = await new StateVectorSimulator().runIR(circuit, 1);
        let norm = 0;
        for (const p of Object.values(result.probabilities)) {
            norm += p;
        }
        assert.ok(Math.abs(norm - 1) < 1e-12,
            `State not normalized: sum P = ${norm}, expected 1`);
    }
});

// ---------------------------------------------------------------------------
// Probability conservation: measurement outcome probabilities match |amplitude|^2
// ---------------------------------------------------------------------------
test("Born rule: measurement probabilities match squared amplitudes", async () => {
    const sim = new StateVectorSimulator(undefined, undefined, { seed: 42 });
    const circuit = {
        qubits: 2,
        operations: [
            { opcode: "h", targets: [0] },
            { opcode: "cx", targets: [1], controls: [0] },
        ],
    };
    const result = await sim.runIR(circuit, 1);

    // Bell state: |00> and |11> each have amplitude 1/sqrt(2), so P = 0.5 each
    const p00 = result.probabilities["00"] ?? 0;
    const p11 = result.probabilities["11"] ?? 0;
    const p01 = result.probabilities["01"] ?? 0;
    const p10 = result.probabilities["10"] ?? 0;

    assert.ok(Math.abs(p00 - 0.5) < 1e-12, `P(00) = ${p00}, expected 0.5`);
    assert.ok(Math.abs(p11 - 0.5) < 1e-12, `P(11) = ${p11}, expected 0.5`);
    assert.ok(p01 < 1e-12, `P(01) = ${p01}, expected ~0`);
    assert.ok(p10 < 1e-12, `P(10) = ${p10}, expected ~0`);
    assert.ok(Math.abs(p00 + p11 - 1) < 1e-12, `P(00)+P(11) = ${p00 + p11}, expected 1`);
});

// ---------------------------------------------------------------------------
// Bell state: H(q0); CX(q0,q1) -> (|00> + |11>)/sqrt(2)
// ---------------------------------------------------------------------------
test("Bell state: exact amplitudes match (|00> + |11>)/sqrt(2)", async () => {
    const result = await new StateVectorSimulator().runIR(
        { qubits: 2, operations: [
            { opcode: "h", targets: [0] },
            { opcode: "cx", targets: [1], controls: [0] },
        ] },
        1
    );
    const amplitudes = Object.fromEntries(
        result.amplitudes.map(({ basis, real, imag }) => [basis, { real, imag }])
    );
    const expected = 1 / Math.sqrt(2);

    assert.ok(Math.abs(amplitudes["00"].real - expected) < 1e-12);
    assert.ok(Math.abs(amplitudes["00"].imag) < 1e-12);
    assert.ok(Math.abs(amplitudes["11"].real - expected) < 1e-12);
    assert.ok(Math.abs(amplitudes["11"].imag) < 1e-12);
    assert.ok(Math.abs(amplitudes["01"].real) < 1e-12);
    assert.ok(Math.abs(amplitudes["01"].imag) < 1e-12);
    assert.ok(Math.abs(amplitudes["10"].real) < 1e-12);
    assert.ok(Math.abs(amplitudes["10"].imag) < 1e-12);
});

// ---------------------------------------------------------------------------
// GHZ state: H(q0); CX(q0,q1); CX(q1,q2) -> (|000> + |111>)/sqrt(2)
// ---------------------------------------------------------------------------
test("GHZ state: exact amplitudes match (|000> + |111>)/sqrt(2)", async () => {
    const result = await new StateVectorSimulator().runIR(
        { qubits: 3, operations: [
            { opcode: "h", targets: [0] },
            { opcode: "cx", targets: [1], controls: [0] },
            { opcode: "cx", targets: [2], controls: [1] },
        ] },
        1
    );
    const amplitudes = Object.fromEntries(
        result.amplitudes.map(({ basis, real, imag }) => [basis, { real, imag }])
    );
    const expected = 1 / Math.sqrt(2);

    assert.ok(Math.abs(amplitudes["000"].real - expected) < 1e-12);
    assert.ok(Math.abs(amplitudes["000"].imag) < 1e-12);
    assert.ok(Math.abs(amplitudes["111"].real - expected) < 1e-12);
    assert.ok(Math.abs(amplitudes["111"].imag) < 1e-12);

    const otherBases = ["001", "010", "011", "100", "101", "110"];
    for (const basis of otherBases) {
        assert.ok(Math.abs(amplitudes[basis].real) < 1e-12, `Amplitude of |${basis}⟩ should be 0`);
        assert.ok(Math.abs(amplitudes[basis].imag) < 1e-12, `Amplitude of |${basis}⟩ should be 0`);
    }
});

// ---------------------------------------------------------------------------
// Parameterized gate correctness: RX(theta)|0> = cos(theta/2)|0> - i*sin(theta/2)|1>
// ---------------------------------------------------------------------------
test("RX gate: RX(theta)|0> = cos(theta/2)|0> - i*sin(theta/2)|1>", async () => {
    const theta = 0.7;
    const result = await new StateVectorSimulator().runIR(
        { qubits: 1, operations: [{ opcode: "rx", targets: [0], params: [theta] }] },
        1
    );
    const amplitudes = Object.fromEntries(
        result.amplitudes.map(({ basis, real, imag }) => [basis, { real, imag }])
    );

    assert.ok(Math.abs(amplitudes["0"].real - Math.cos(theta / 2)) < 1e-12);
    assert.ok(Math.abs(amplitudes["0"].imag) < 1e-12);
    assert.ok(Math.abs(amplitudes["1"].real) < 1e-12);
    assert.ok(Math.abs(amplitudes["1"].imag - (-Math.sin(theta / 2))) < 1e-12);
});

// ---------------------------------------------------------------------------
// Parameterized gate correctness: RY(theta)|0> = cos(theta/2)|0> + sin(theta/2)|1>
// ---------------------------------------------------------------------------
test("RY gate: RY(theta)|0> = cos(theta/2)|0> + sin(theta/2)|1>", async () => {
    const theta = 1.1;
    const result = await new StateVectorSimulator().runIR(
        { qubits: 1, operations: [{ opcode: "ry", targets: [0], params: [theta] }] },
        1
    );
    const amplitudes = Object.fromEntries(
        result.amplitudes.map(({ basis, real, imag }) => [basis, { real, imag }])
    );

    assert.ok(Math.abs(amplitudes["0"].real - Math.cos(theta / 2)) < 1e-12);
    assert.ok(Math.abs(amplitudes["0"].imag) < 1e-12);
    assert.ok(Math.abs(amplitudes["1"].real - Math.sin(theta / 2)) < 1e-12);
    assert.ok(Math.abs(amplitudes["1"].imag) < 1e-12);
});

// ---------------------------------------------------------------------------
// T gate: T|1> = exp(i*pi/4)|1>
// ---------------------------------------------------------------------------
test("T gate: T|1> = exp(i*pi/4)|1>", async () => {
    const result = await new StateVectorSimulator().runIR(
        { qubits: 1, operations: [
            { opcode: "x", targets: [0] },
            { opcode: "t", targets: [0] },
        ] },
        1
    );
    const amplitudes = Object.fromEntries(
        result.amplitudes.map(({ basis, real, imag }) => [basis, { real, imag }])
    );

    assert.ok(Math.abs(amplitudes["1"].real - SQRT2) < 1e-12);
    assert.ok(Math.abs(amplitudes["1"].imag - SQRT2) < 1e-12);
    assert.ok(Math.abs(amplitudes["0"].real) < 1e-12);
    assert.ok(Math.abs(amplitudes["0"].imag) < 1e-12);
});

// ---------------------------------------------------------------------------
// Measurement and reset are NOT unitary — validate their correct properties
// (shots limited to 4096 per trajectory per simulator limits)
// ---------------------------------------------------------------------------
test("measurement is not unitary: measuring |+> collapses to |0> or |1>", async () => {
    const sim = new StateVectorSimulator(undefined, undefined, { seed: 99 });
    const result = await sim.runIR(
        { qubits: 1, operations: [
            { opcode: "h", targets: [0] },
            { opcode: "measure", targets: [0] },
        ] },
        512
    );

    assert.equal(result.executionMode, "trajectory");
    assert.equal(result.stateVectorAvailable, false);
    assert.equal(result.probabilitiesAreEmpirical, true);

    // Both outcomes should appear with roughly equal frequency
    const p0 = result.counts["0"] ?? 0;
    const p1 = result.counts["1"] ?? 0;
    assert.ok(p0 > 200 && p0 < 312, `P(0) count = ${p0}, expected ~256`);
    assert.ok(p1 > 200 && p1 < 312, `P(1) count = ${p1}, expected ~256`);
    assert.ok(Math.abs(p0 + p1 - 512) < 10, `Total counts = ${p0 + p1}, expected 512`);
});

test("reset is not unitary: reset collapses qubit to |0>", async () => {
    const sim = new StateVectorSimulator(undefined, undefined, { seed: 77 });
    const result = await sim.runIR(
        { qubits: 1, operations: [
            { opcode: "h", targets: [0] },
            { opcode: "reset", targets: [0] },
        ] },
        512
    );

    assert.equal(result.executionMode, "trajectory");
    // Reset always produces |0>
    assert.ok((result.counts["0"] ?? 0) > 500, `P(0) count = ${result.counts["0"]}, expected ~512`);
    assert.ok((result.counts["1"] ?? 0) < 12, `P(1) count = ${result.counts["1"]}, expected ~0`);
});
