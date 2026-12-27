"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.StabilizerSimulator = void 0;

const SilqCompiler_1 = require("./backend/src/compiler/SilqCompiler");
const languages_1 = require("./backend/src/languages");

// Set of Clifford gate opcodes supported by the stabilizer engine.
const CLIFFORD_OPCODES = new Set([
    "h", "x", "y", "z", "s", "sdg", "cx", "cz", "swap", "measure", "reset"
]);

// Maximum number of qubits for which state-vector enumeration (stateVector,
// amplitudes) is supported. Beyond this, constructing a 2^n state vector would
// require exponential memory and is explicitly disallowed.
const MAX_STATE_VECTOR_QUBITS = 12;

/**
 * Binary symplectic tableau (Aaronson-Gottesman representation) for an
 * n-qubit stabilizer state.
 *
 * The tableau has 2n rows and 2n columns (stored as a flat Uint8Array):
 *   - Rows 0..n-1:   stabilizer generators g_0..g_{n-1}
 *   - Rows n..2n-1:  destabilizer generators h_0..h_{n-1}
 *   - Cols 0..n-1:   X part (M[r][c] = 1 means generator r has X on qubit c)
 *   - Cols n..2n-1:  Z part (M[r][n+c] = 1 means generator r has Z on qubit c)
 *
 * A separate sign vector of length 2n tracks the phase:
 *   sign[r] = 0  => generator r has +1 phase
 *   sign[r] = 1  => generator r has -1 phase
 *
 * The stabilizer condition: generator r satisfies
 *   (-1)^{sign[r]} P_r |ψ⟩ = |ψ⟩
 * where P_r is the Pauli operator encoded by row r.
 *
 * Qubit 0 is the least significant bit (LSB), matching the convention used
 * by the existing StateVectorSimulator and DensityMatrixSimulator.
 */
class StabilizerTableau {
    constructor(n) {
        this.n = n;
        this.size = 2 * n;
        // Row-major 2n × 2n boolean matrix, one byte per entry.
        this.M = new Uint8Array(this.size * this.size);
        // Sign vector, one byte per entry (0 or 1).
        this.sign = new Uint8Array(this.size);
    }
}

/**
 * Stabilizer simulator implementing the Gottesman-Knill theorem.
 *
 * Simulates Clifford circuits (H, X, Y, Z, S, S†, CNOT, CZ, SWAP, measure,
 * reset) in polynomial time using an Aaronson-Gottesman binary symplectic
 * tableau. Non-Clifford gates (T, T†, rotations, Toffoli, etc.) are
 * explicitly rejected with a descriptive error.
 *
 * Time complexity:   O(n²) per single-qubit/two-qubit Clifford gate,
 *                    O(n²) per single-qubit measurement.
 * Space complexity:  O(n²) for the tableau (4n² + 2n bytes).
 *
 * This engine cannot efficiently simulate arbitrary quantum circuits; it is
 * restricted to Clifford operations by the Gottesman-Knill theorem.
 */
class StabilizerSimulator {
    constructor(compiler, registry, options) {
        // Compatibility: new StabilizerSimulator(options)
        if (options === undefined && compiler !== undefined && typeof compiler === 'object' && compiler !== null && !Array.isArray(compiler)) {
            options = compiler;
            compiler = undefined;
            registry = undefined;
        }
        this.compiler = compiler || new SilqCompiler_1.SilqCompiler();
        this.registry = registry || languages_1.defaultLanguageRegistry;
        this.n = 0;
        this.tableau = null;
        this.maxQubits = options?.maxQubits ?? 100;
        this.maxOperations = options?.maxOperations ?? 10000;
        this.maxShots = options?.maxShots ?? 100000;
        this.memoryBudgetMB = options?.memoryBudgetMB ?? 1024;
        this.maxResultAmplitudes = options?.maxResultAmplitudes ?? (1 << 20);
        this.cancelled = false;
        this.rng = Math.random;
        this.samplingRng = Math.random;
        if (options?.rng) {
            this.rng = options.rng;
            this.samplingRng = options.rng;
        }
        else if (options?.seed != null) {
            this.rng = StabilizerSimulator.createMulberry32(options.seed);
            this.samplingRng = StabilizerSimulator.createMulberry32(options.seed ^ 0x9E3779B9);
        }
        else {
            this.rng = Math.random;
            this.samplingRng = Math.random;
        }
    }

    setSeed(seed) {
        if (seed === null) {
            this.rng = Math.random;
            this.samplingRng = Math.random;
        }
        else {
            this.rng = StabilizerSimulator.createMulberry32(seed);
            this.samplingRng = StabilizerSimulator.createMulberry32(seed ^ 0x9E3779B9);
        }
    }

    static createMulberry32(seed) {
        let s = seed >>> 0;
        const random = () => {
            s = (s + 0x6d2b79f5) >>> 0;
            let t = Math.imul(s ^ (s >>> 15), 1 | s);
            t = (t + Math.imul(t ^ (s >>> 7), 61 | t)) ^ t;
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
        random.getState = () => s;
        random.setState = (state) => { s = state >>> 0; };
        return random;
    }

    /**
     * Initialize the stabilizer state to |0...0⟩⟨0...0|.
     *
     * Stabilizer generators: g_j = Z_j  (rows 0..n-1)
     * Destabilizer generators: h_j = X_j  (rows n..2n-1)
     * All signs are +1 (sign = 0).
     */
    initialize(qubits) {
        if (!Number.isInteger(qubits) || qubits < 1 || qubits > this.maxQubits) {
            throw new Error(`Stabilizer simulation supports 1–${this.maxQubits} qubits.`);
        }
        const n = qubits;
        const size = 2 * n;
        this.n = n;
        this.tableau = new StabilizerTableau(n);
        const M = this.tableau.M;
        for (let j = 0; j < n; j++) {
            M[j * size + (n + j)] = 1;   // g_j = Z_j: Z part of column j
            M[(n + j) * size + j] = 1;    // h_j = X_j: X part of column j
        }
        // All signs remain 0 (+1 phase).
    }

    assertQubit(qubit) {
        if (!Number.isInteger(qubit) || qubit < 0 || qubit >= this.n) {
            throw new Error(`Invalid qubit index ${qubit}.`);
        }
    }

    supportsGate(opcode) {
        return CLIFFORD_OPCODES.has(opcode);
    }

    getLimits() {
        return {
            maxQubits: this.maxQubits,
            maxOperations: this.maxOperations,
            maxShots: this.maxShots,
            engineType: "stabilizer",
            memoryBudgetMB: this.memoryBudgetMB,
        };
    }

    estimateMemoryMB(qubits) {
        if (!Number.isInteger(qubits) || qubits < 1) {
            throw new Error("Qubit count must be a positive integer.");
        }
        if (qubits > 30) {
            throw new Error(`Qubit count ${qubits} would cause integer overflow in tableau sizing.`);
        }
        const size = 2 * qubits;
        const tableauBytes = size * size; // Uint8Array, 1 byte per entry
        const signBytes = size;           // Uint8Array, 1 byte per entry
        const checkpointBytes = tableauBytes + signBytes;
        const peakBytes = tableauBytes + checkpointBytes;
        return {
            qubits,
            size,
            tableauBytes,
            tableauMB: tableauBytes / (1024 * 1024),
            signBytes,
            checkpointBytes,
            checkpointMB: checkpointBytes / (1024 * 1024),
            peakBytes,
            peakMB: peakBytes / (1024 * 1024),
        };
    }

    // ------------------------------------------------------------------
    // Gate update algorithms (Aaronson-Gottesman tableau conventions)
    // ------------------------------------------------------------------

    /** H on qubit q: swap X/Z columns, flip sign for Y rows. */
    applyH(q) {
        const n = this.n;
        const size = 2 * n;
        const M = this.tableau.M;
        const sign = this.tableau.sign;
        for (let r = 0; r < size; r++) {
            const idxX = r * size + q;
            const idxZ = r * size + n + q;
            const x = M[idxX];
            const z = M[idxZ];
            M[idxX] = z;
            M[idxZ] = x;
            // H Y H = -Y: rows that had Y (both X and Z) flip sign.
            if (x === 1 && z === 1) {
                sign[r] ^= 1;
            }
        }
    }

    /** S or S† on qubit q. isSdg=true selects S†. */
    applyS(q, isSdg) {
        const n = this.n;
        const size = 2 * n;
        const M = this.tableau.M;
        const sign = this.tableau.sign;
        for (let r = 0; r < size; r++) {
            const idxX = r * size + q;
            const idxZ = r * size + n + q;
            const x = M[idxX];
            const z = M[idxZ];
            if (x === 1) {
                M[idxZ] = z ^ 1; // toggle Z
                if (isSdg) {
                    // S† X S = -Y: X-only row (z=0) flips sign.
                    if (z === 0) {
                        sign[r] ^= 1;
                    }
                }
                else {
                    // S X S† = Y: Y-row (z=1) flips sign.
                    if (z === 1) {
                        sign[r] ^= 1;
                    }
                }
            }
        }
    }

    /** X on qubit q: flip sign of rows with Z on q. */
    applyX(q) {
        const n = this.n;
        const size = 2 * n;
        const M = this.tableau.M;
        const sign = this.tableau.sign;
        const colZ = n + q;
        for (let r = 0; r < size; r++) {
            if (M[r * size + colZ] === 1) {
                sign[r] ^= 1;
            }
        }
    }

    /** Z on qubit q: flip sign of rows with X on q. */
    applyZ(q) {
        const n = this.n;
        const size = 2 * n;
        const M = this.tableau.M;
        const sign = this.tableau.sign;
        for (let r = 0; r < size; r++) {
            if (M[r * size + q] === 1) {
                sign[r] ^= 1;
            }
        }
    }

    /** Y on qubit q: flip sign of rows with exactly one of X or Z on q. */
    applyY(q) {
        const n = this.n;
        const size = 2 * n;
        const M = this.tableau.M;
        const sign = this.tableau.sign;
        for (let r = 0; r < size; r++) {
            const x = M[r * size + q];
            const z = M[r * size + n + q];
            if (x !== z) {
                sign[r] ^= 1;
            }
        }
    }

    /** CNOT(c, t): control c, target t.
     *  X_c -> X_c · X_t,  Z_t -> Z_c · Z_t
     *  Sign flips if row has X on c AND Z on t (anticommutes with the gate).
     */
    applyCNOT(c, t) {
        const n = this.n;
        const size = 2 * n;
        const M = this.tableau.M;
        const sign = this.tableau.sign;
        const colZc = n + c;
        const colZt = n + t;
        for (let r = 0; r < size; r++) {
            const xc = M[r * size + c];
            const xt = M[r * size + t];
            const zc = M[r * size + colZc];
            const zt = M[r * size + colZt];
            // X[t] ^= X[c]; Z[c] ^= Z[t]
            M[r * size + t] = xt ^ xc;
            M[r * size + colZc] = zc ^ zt;
            // Sign flip if old X[c] == 1 AND old Z[t] == 1.
            if (xc === 1 && zt === 1) {
                sign[r] ^= 1;
            }
        }
    }

    /** CZ(c, t): implemented as H(t) · CNOT(c,t) · H(t). */
    applyCZ(c, t) {
        this.applyH(t);
        this.applyCNOT(c, t);
        this.applyH(t);
    }

    /** SWAP(a, b): swap columns a and b in X and Z parts. */
    applySWAP(a, b) {
        const n = this.n;
        const size = 2 * n;
        const M = this.tableau.M;
        for (let r = 0; r < size; r++) {
            // Swap X columns.
            const idxA = r * size + a;
            const idxB = r * size + b;
            const tmpX = M[idxA];
            M[idxA] = M[idxB];
            M[idxB] = tmpX;
            // Swap Z columns.
            const idxZA = r * size + n + a;
            const idxZB = r * size + n + b;
            const tmpZ = M[idxZA];
            M[idxZA] = M[idxZB];
            M[idxZB] = tmpZ;
        }
    }

    // ------------------------------------------------------------------
    // Measurement
    // ------------------------------------------------------------------

    /**
     * Swap two rows of the tableau (both X/Z parts and sign).
     */
    swapRows(r1, r2) {
        const n = this.n;
        const size = 2 * n;
        const M = this.tableau.M;
        const sign = this.tableau.sign;
        const base1 = r1 * size;
        const base2 = r2 * size;
        for (let c = 0; c < size; c++) {
            const tmp = M[base1 + c];
            M[base1 + c] = M[base2 + c];
            M[base2 + c] = tmp;
        }
        const tmpS = sign[r1];
        sign[r1] = sign[r2];
        sign[r2] = tmpS;
    }

    /**
     * XOR row r with row `xorWith`, updating the sign of row r.
     * The sign update accounts for the symplectic inner product of the
     * two Pauli operators before the XOR.
     */
    xorRowsWithSign(r, xorWith) {
        const n = this.n;
        const size = 2 * n;
        const M = this.tableau.M;
        const sign = this.tableau.sign;
        const baseR = r * size;
        const baseW = xorWith * size;
        // Symplectic product of row r and row xorWith (before modification).
        let symplectic = 0;
        for (let c = 0; c < n; c++) {
            symplectic ^= (M[baseR + c] & M[baseW + n + c]);   // a_x · b_z
            symplectic ^= (M[baseR + n + c] & M[baseW + c]);   // a_z · b_x
        }
        symplectic &= 1;
        // XOR row r with row xorWith.
        for (let c = 0; c < size; c++) {
            M[baseR + c] ^= M[baseW + c];
        }
        // Update sign: sign[r] ^= sign[xorWith] ^ symplectic.
        sign[r] ^= sign[xorWith] ^ symplectic;
    }

    /**
     * Measure a Pauli operator on qubit q.
     * pauliType: 0 = Z, 1 = X, 2 = Y.
     * Returns { deterministic: boolean, outcome: 0 | 1 }.
     *
     * Uses the Aaronson-Gottesman "replace stabilizer with P" approach:
     * 1. Find a stabilizer row that anticommutes with P.
     * 2. If found (random outcome): replace that row with P, XOR all other
     *    anticommuting stabilizer rows with P, sample outcome.
     * 3. If not found (deterministic): P is in the stabilizer group;
     *    compute the sign from the tableau.
     */
    measurePauli(pauliType, q) {
        const n = this.n;
        const size = 2 * n;
        const M = this.tableau.M;
        const sign = this.tableau.sign;

        // Pauli column for symplectic checks:
        // Z_q: X part column q; X_q: Z part column n+q; Y_q: both
        const pauliXCol = q;
        const pauliZCol = n + q;

        // Scan stabilizer rows (0..n-1) for one that anticommutes with P.
        let antiRow = -1;
        for (let r = 0; r < n; r++) {
            let anticommutes = false;
            if (pauliType === 0) { // Z_q: anticommutes if row has X on q
                anticommutes = M[r * size + pauliXCol] === 1;
            }
            else if (pauliType === 1) { // X_q: anticommutes if row has Z on q
                anticommutes = M[r * size + pauliZCol] === 1;
            }
            else { // Y_q: anticommutes if row has exactly one of X or Z on q
                anticommutes = M[r * size + pauliXCol] !== M[r * size + pauliZCol];
            }
            if (anticommutes) {
                antiRow = r;
                break;
            }
        }

        if (antiRow !== -1) {
            // Random outcome: replace stabilizer row antiRow with P.
            // Build P's row: X part and Z part based on pauliType.
            const newRow = antiRow * size;
            const baseA = newRow;
            // Clear the row first.
            for (let c = 0; c < size; c++) {
                M[newRow + c] = 0;
            }
            if (pauliType === 0) { // Z_q
                M[newRow + pauliZCol] = 1;
            }
            else if (pauliType === 1) { // X_q
                M[newRow + pauliXCol] = 1;
            }
            else { // Y_q: both X and Z on q
                M[newRow + pauliXCol] = 1;
                M[newRow + pauliZCol] = 1;
            }

            // Sample outcome.
            const outcome = this.rng() < 0.5 ? 0 : 1;
            sign[antiRow] = outcome;

            // XOR all other stabilizer rows that anticommute with P.
            // Since row antiRow now contains P (which has X on q for Z_q measurement,
            // or Z on q for X_q measurement), XORing with it toggles the
            // corresponding component in other rows.
            for (let r = 0; r < n; r++) {
                if (r === antiRow) continue;
                let anticommutes = false;
                if (pauliType === 0) {
                    anticommutes = M[r * size + pauliXCol] === 1;
                }
                else if (pauliType === 1) {
                    anticommutes = M[r * size + pauliZCol] === 1;
                }
                else {
                    anticommutes = M[r * size + pauliXCol] !== M[r * size + pauliZCol];
                }
                if (anticommutes) {
                    const baseR = r * size;
                    // Symplectic product before XOR.
                    let symplectic = 0;
                    for (let c = 0; c < n; c++) {
                        symplectic ^= (M[baseR + c] & M[baseA + n + c]);
                        symplectic ^= (M[baseR + n + c] & M[baseA + c]);
                    }
                    symplectic &= 1;
                    // XOR row r with row antiRow.
                    for (let c = 0; c < size; c++) {
                        M[baseR + c] ^= M[baseA + c];
                    }
                    sign[r] ^= sign[antiRow] ^ symplectic;
                }
            }

            // Update destabilizer rows to maintain the symplectic basis.
            // Destabilizer row antiRow should anticommute with new g_antiRow = P.
            // X_q anticommutes with Z_q; use X_q as the new destabilizer.
            // For other destabilizer rows j, check if they still anticommute
            // with new g_j; if not, fix by XORing with P.
            const destabilizerAntiRow = n + antiRow;
            // Set destabilizer antiRow to X_q (anticommutes with Z_q, or appropriate Pauli).
            for (let c = 0; c < size; c++) {
                M[destabilizerAntiRow * size + c] = 0;
            }
            M[destabilizerAntiRow * size + pauliXCol] = 1; // X on q
            sign[destabilizerAntiRow] = 0;

            for (let j = 0; j < n; j++) {
                if (j === antiRow) continue;
                const baseJ = j * size;
                const baseNJ = (n + j) * size;
                // Check if destabilizer row j still anticommutes with stabilizer row j.
                let antiCommutes = false;
                for (let c = 0; c < n; c++) {
                    antiCommutes ^= (M[baseJ + c] & M[baseNJ + n + c]);
                    antiCommutes ^= (M[baseJ + n + c] & M[baseNJ + c]);
                }
                antiCommutes &= 1;
                if (!antiCommutes) {
                    // XOR destabilizer row j with P's row (row antiRow).
                    let symplectic = 0;
                    for (let c = 0; c < n; c++) {
                        symplectic ^= (M[baseNJ + c] & M[baseA + n + c]);
                        symplectic ^= (M[baseNJ + n + c] & M[baseA + c]);
                    }
                    symplectic &= 1;
                    for (let c = 0; c < size; c++) {
                        M[baseNJ + c] ^= M[baseA + c];
                    }
                    sign[n + j] ^= sign[antiRow] ^ symplectic;
                }
            }

            return { deterministic: false, outcome };
        }
            else {
                // Deterministic outcome: compute via Gaussian elimination.
                const outcome = this.computeDeterministicMeasurement(M, sign, n, q);
                return { deterministic: true, outcome };
            }
    }

    /** Measure qubit q in the computational (Z) basis. Returns 0 or 1. */
    measureNow(qubit) {
        this.assertQubit(qubit);
        const result = this.measurePauli(0, qubit);
        return result.outcome;
    }

    async measure(qubit) {
        return this.measureNow(qubit);
    }

    // ------------------------------------------------------------------
    // Operation dispatcher
    // ------------------------------------------------------------------

    apply(operation) {
        const opcode = operation.opcode;
        if (!CLIFFORD_OPCODES.has(opcode)) {
            throw new Error(`Stabilizer engine does not support non-Clifford gate '${opcode}'`);
        }
        const targets = operation.targets || [];
        const a = targets[0];
        const b = targets[1];

        switch (opcode) {
            case "h":
                this.assertQubit(a);
                this.applyH(a);
                break;
            case "x":
                this.assertQubit(a);
                this.applyX(a);
                break;
            case "y":
                this.assertQubit(a);
                this.applyY(a);
                break;
            case "z":
                this.assertQubit(a);
                this.applyZ(a);
                break;
            case "s":
                this.assertQubit(a);
                this.applyS(a, false);
                break;
            case "sdg":
                this.assertQubit(a);
                this.applyS(a, true);
                break;
            case "cx": {
                const control = (operation.controls && operation.controls[0] !== undefined)
                    ? operation.controls[0]
                    : a;
                const target = (operation.targets && operation.targets[0] !== undefined)
                    ? operation.targets[0]
                    : b;
                this.assertQubit(control);
                this.assertQubit(target);
                this.applyCNOT(control, target);
                break;
            }
            case "cz": {
                const control = (operation.controls && operation.controls[0] !== undefined)
                    ? operation.controls[0]
                    : a;
                const target = (operation.targets && operation.targets[0] !== undefined)
                    ? operation.targets[0]
                    : b;
                this.assertQubit(control);
                this.assertQubit(target);
                this.applyCZ(control, target);
                break;
            }
            case "swap":
                this.assertQubit(a);
                this.assertQubit(b);
                this.applySWAP(a, b);
                break;
            case "measure":
                this.assertQubit(a);
                this.measureNow(a);
                break;
            case "reset":
                this.assertQubit(a);
                // Reset = measure Z, then apply X if outcome was 1.
                const outcome = this.measureNow(a);
                if (outcome === 1) {
                    this.applyX(a);
                }
                break;
            default:
                throw new Error(`Stabilizer engine does not support non-Clifford gate '${opcode}'`);
        }
    }

    // ------------------------------------------------------------------
    // runIR
    // ------------------------------------------------------------------

    async runIR(ir, shots = 1024) {
        if (!Number.isInteger(ir.qubits) || ir.qubits < 1 || ir.qubits > this.maxQubits) {
            throw new Error(`Stabilizer simulation supports 1–${this.maxQubits} qubits.`);
        }
        if (!Array.isArray(ir.operations)) {
            throw new Error("Invalid QuantumIR: operations must be an array.");
        }
        if (ir.operations.length > this.maxOperations) {
            throw new Error(`Circuit operation count (${ir.operations.length}) exceeds the maximum allowed limit of ${this.maxOperations}.`);
        }
        if (!Number.isInteger(shots) || shots < 1 || shots > this.maxShots) {
            throw new Error(`Invalid shots count: must be an integer between 1 and ${this.maxShots}.`);
        }

        this.cancelled = false;
        const started = performance.now();

        const hasMeasurement = ir.operations.some(
            (op) => op.opcode === "measure" || op.opcode === "reset"
        );

        let counts;
        let probabilities;
        let probabilitiesAreEmpirical;

        if (hasMeasurement && shots > 1) {
            // Per-shot execution: re-run the circuit for each shot because
            // measurements are random and collapse the state.
            counts = {};
            for (let shot = 0; shot < shots; shot++) {
                if (this.cancelled) throw new Error("Simulation stopped.");
                this.initialize(ir.qubits);
                for (const operation of ir.operations) {
                    if (this.cancelled) throw new Error("Simulation stopped.");
                    this.apply(operation);
                }
                const basis = this.sampleBasisState();
                counts[basis] = (counts[basis] ?? 0) + 1;
            }
            probabilitiesAreEmpirical = true;
            const total = Object.values(counts).reduce((a, b) => a + b, 0);
            probabilities = {};
            for (const [state, count] of Object.entries(counts)) {
                probabilities[state] = count / total;
            }
        }
        else {
            // Single execution: apply all operations, then compute probabilities.
            this.initialize(ir.qubits);
            for (const operation of ir.operations) {
                if (this.cancelled) throw new Error("Simulation stopped.");
                this.apply(operation);
            }
            probabilities = this.probabilities();
            counts = this.sample(probabilities, shots);
            probabilitiesAreEmpirical = false;
        }

        const includeFullState = this.n <= MAX_STATE_VECTOR_QUBITS;
        return {
            shots,
            counts,
            probabilities,
            executionMode: hasMeasurement ? "trajectory" : "unitary",
            stateVectorAvailable: includeFullState,
            probabilitiesAreEmpirical,
            stateVector: includeFullState ? this.stateVector() : [],
            registers: includeFullState ? this.registers() : [],
            amplitudes: includeFullState ? this.amplitudes() : [],
            elapsedMs: Math.round(performance.now() - started),
        };
    }

    /**
     * Measure all qubits in the Z basis and return the bitstring
     * (most significant qubit first; qubit 0 is LSB).
     * Collapses the state to a computational basis state.
     */
    sampleBasisState() {
        const n = this.n;
        const bits = new Array(n);
        for (let q = 0; q < n; q++) {
            bits[q] = this.measureNow(q);
        }
        let basisStr = "";
        for (let q = n - 1; q >= 0; q--) {
            basisStr += String(bits[q]);
        }
        return basisStr;
    }

    // ------------------------------------------------------------------
    // Probabilities (analytic for stabilizer states, n <= 12)
    // ------------------------------------------------------------------

    probabilities() {
        const n = this.n;
        if (n > MAX_STATE_VECTOR_QUBITS) {
            return {};
        }
        const probs = {};
        const totalStates = 1 << n;
        for (let b = 0; b < totalStates; b++) {
            const p = this.computeBasisProbability(b);
            if (p > 0) {
                const basisStr = b.toString(2).padStart(n, "0");
                probs[basisStr] = p;
            }
        }
        return probs;
    }

    /**
     * Compute P(b) for basis state b (integer, qubit 0 = LSB).
     *
     * Method: measure all qubits in order on a clone of the tableau.
     * Deterministic measurements must match b_q; random measurements each
     * contribute a factor of 1/2. The pattern of random/deterministic
     * measurements is outcome-independent for stabilizer states, so we can
     * use a fixed arbitrary outcome (0) for random measurements on the clone.
     */
    computeBasisProbability(b) {
        const n = this.n;
        const size = 2 * n;
        // Clone the tableau.
        const M = new Uint8Array(this.tableau.M);
        const sign = new Uint8Array(this.tableau.sign);
        let randomCount = 0;

        for (let q = 0; q < n; q++) {
            const desired = (b >> q) & 1; // qubit q is LSB

            // Scan stabilizer rows (0..n-1) for one with X on q
            // (anticommutes with Z_q).
            let antiRow = -1;
            for (let r = 0; r < n; r++) {
                if (M[r * size + q] === 1) {
                    antiRow = r;
                    break;
                }
            }

            if (antiRow !== -1) {
                // Random measurement: contributes factor of 1/2.
                randomCount++;
                // Force the outcome to `desired` on the clone by replacing
                // the antiRow with Z_q and setting its sign.
                const baseA = antiRow * size;
                for (let c = 0; c < size; c++) {
                    M[baseA + c] = 0;
                }
                M[baseA + n + q] = 1; // Z on q
                sign[antiRow] = desired; // force outcome = desired

                // XOR all other stabilizer rows that have X on q.
                for (let r = 0; r < n; r++) {
                    if (r === antiRow) continue;
                    if (M[r * size + q] === 1) {
                        const baseR = r * size;
                        let symplectic = 0;
                        for (let c = 0; c < n; c++) {
                            symplectic ^= (M[baseR + c] & M[baseA + n + c]);
                            symplectic ^= (M[baseR + n + c] & M[baseA + c]);
                        }
                        symplectic &= 1;
                        for (let c = 0; c < size; c++) {
                            M[baseR + c] ^= M[baseA + c];
                        }
                        sign[r] ^= sign[antiRow] ^ symplectic;
                    }
                }

                // Update destabilizer rows.
                const destabilizerAntiRow = n + antiRow;
                for (let c = 0; c < size; c++) {
                    M[destabilizerAntiRow * size + c] = 0;
                }
                M[destabilizerAntiRow * size + q] = 1; // X on q
                sign[destabilizerAntiRow] = 0;

                for (let j = 0; j < n; j++) {
                    if (j === antiRow) continue;
                    const baseJ = j * size;
                    const baseNJ = (n + j) * size;
                    let antiCommutes = 0;
                    for (let c = 0; c < n; c++) {
                        antiCommutes ^= (M[baseJ + c] & M[baseNJ + n + c]);
                        antiCommutes ^= (M[baseJ + n + c] & M[baseNJ + c]);
                    }
                    antiCommutes &= 1;
                    if (!antiCommutes) {
                        let symplectic = 0;
                        for (let c = 0; c < n; c++) {
                            symplectic ^= (M[baseNJ + c] & M[baseA + n + c]);
                            symplectic ^= (M[baseNJ + n + c] & M[baseA + c]);
                        }
                        symplectic &= 1;
                        for (let c = 0; c < size; c++) {
                            M[baseNJ + c] ^= M[baseA + c];
                        }
                        sign[n + j] ^= sign[antiRow] ^ symplectic;
                    }
                }
            }
            else {
                // Deterministic measurement: compute sign of Z_q in stabilizer
                // group via Gaussian elimination over GF(2).
                const outcome = this.computeDeterministicMeasurement(M, sign, n, q);
                if (outcome !== desired) {
                    return 0;
                }
            }
        }
        return Math.pow(0.5, randomCount);
    }

    /**
     * Compute the deterministic measurement outcome of Z_q on a stabilizer
     * state represented by (M, sign). Since Z_q commutes with all stabilizers,
     * Z_q = ±∏ g_i^{c_i}. Solve for c_i via Gaussian elimination, then compute
     * outcome = (phase + Σ s_i·c_i) mod 2.
     */
    computeDeterministicMeasurement(M, sign, n, q) {
        const size = 2 * n;

        // Build the linear system: find c_i such that
        //   XOR_{i: c_i=1} M[i][j] = 0        for all j (X part = 0)
        //   XOR_{i: c_i=1} M[i][n+j] = δ_{jq}  for all j (Z part = unit_q)
        //
        // Variables: c_0, ..., c_{n-1}. Equations: 2n.
        // We solve for c_i using Gaussian elimination over GF(2).

        // Augmented matrix: rows = equations, cols = n variables + 1 RHS.
        const rows = 2 * n;
        const cols = n + 1;
        const A = new Uint8Array(rows * cols);

        // X part equations: XOR_{i} c_i * M[i][j] = 0 for each j
        for (let j = 0; j < n; j++) {
            const row = j;
            for (let i = 0; i < n; i++) {
                A[row * cols + i] = M[i * size + j];
            }
            A[row * cols + n] = 0;
        }

        // Z part equations: XOR_{i} c_i * M[i][n+j] = δ_{jq} for each j
        for (let j = 0; j < n; j++) {
            const row = n + j;
            for (let i = 0; i < n; i++) {
                A[row * cols + i] = M[i * size + n + j];
            }
            A[row * cols + n] = (j === q) ? 1 : 0;
        }

        // Gaussian elimination over GF(2)
        let pivotRow = 0;
        const pivotCol = new Array(n).fill(-1);
        for (let col = 0; col < n && pivotRow < rows; col++) {
            // Find pivot
            let found = -1;
            for (let r = pivotRow; r < rows; r++) {
                if (A[r * cols + col] === 1) {
                    found = r;
                    break;
                }
            }
            if (found === -1) continue;
            // Swap rows
            if (found !== pivotRow) {
                for (let c = 0; c < cols; c++) {
                    const tmp = A[pivotRow * cols + c];
                    A[pivotRow * cols + c] = A[found * cols + c];
                    A[found * cols + c] = tmp;
                }
            }
            // Eliminate
            for (let r = 0; r < rows; r++) {
                if (r !== pivotRow && A[r * cols + col] === 1) {
                    for (let c = 0; c < cols; c++) {
                        A[r * cols + c] ^= A[pivotRow * cols + c];
                    }
                }
            }
            pivotCol[col] = pivotRow;
            pivotRow++;
        }

        // Extract solution c_i
        const c = new Array(n).fill(0);
        for (let i = 0; i < n; i++) {
            const pr = pivotCol[i];
            if (pr !== -1) {
                c[i] = A[pr * cols + n];
            }
        }

        // Compute ∏ P_i^{c_i} to determine if it equals +Z_q or -Z_q.
        // P_i is the bare Pauli of stabilizer row i (sign bit stripped).
        // Multiply all P_i where c_i = 1, tracking the sign.
        let prodSign = 0; // 0 = +I, 1 = -I
        let prodX = 0;    // bitmask of X part
        let prodZ = 0;    // bitmask of Z part

        for (let i = 0; i < n; i++) {
            if (c[i] === 0) continue;
            // Compute X and Z bitmasks of P_i
            let piX = 0;
            let piZ = 0;
            for (let j = 0; j < n; j++) {
                if (M[i * size + j] === 1) piX |= (1 << j);
                if (M[i * size + n + j] === 1) piZ |= (1 << j);
            }
            // Pauli multiplication: (prodX, prodZ, prodSign) × (piX, piZ, 0)
            // Result X = prodX XOR piX, Result Z = prodZ XOR piZ
            // Sign change depends on anticommutation
            let anticommute = 0;
            for (let j = 0; j < n; j++) {
                anticommute ^= ((prodX >> j) & 1) & ((piZ >> j) & 1);
                anticommute ^= ((prodZ >> j) & 1) & ((piX >> j) & 1);
            }
            anticommute &= 1;
            prodSign ^= anticommute;
            prodX ^= piX;
            prodZ ^= piZ;
        }

        // ∏ P_i^{c_i} should equal ±Z_q.
        // Check: prodX should be 0, prodZ should be (1 << q).
        // If prodZ == (1 << q), then ∏ P_i^{c_i} = (-1)^{prodSign} · Z_q.
        // Z_q = (-1)^{prodSign} · ∏ P_i^{c_i}.
        // Z_q|ψ⟩ = (-1)^{prodSign} · ∏ g_i^{c_i}|ψ⟩
        //         = (-1)^{prodSign} · ∏ (-1)^{s_i c_i}|ψ⟩
        //         = (-1)^{prodSign + Σ s_i c_i}|ψ⟩
        let sum = prodSign;
        for (let i = 0; i < n; i++) {
            if (c[i] === 1 && sign[i] === 1) {
                sum ^= 1;
            }
        }
        return sum; // 0 = outcome 0, 1 = outcome 1
    }

    // ------------------------------------------------------------------
    // Sampling
    // ------------------------------------------------------------------

    sample(probabilities, shots) {
        const rows = Object.entries(probabilities);
        const counts = {};
        if (rows.length === 0 || shots <= 0) return counts;
        const totalProb = rows.reduce((acc, [, p]) => acc + p, 0);
        const cdf = [];
        let cumulative = 0;
        for (let i = 0; i < rows.length; i++) {
            cumulative += rows[i][1] / totalProb;
            cdf.push([rows[i][0], i === rows.length - 1 ? 1.0 : cumulative]);
        }
        for (let shot = 0; shot < shots; shot++) {
            const r = this.samplingRng();
            for (const [state, threshold] of cdf) {
                if (r <= threshold) {
                    counts[state] = (counts[state] ?? 0) + 1;
                    break;
                }
            }
        }
        return counts;
    }

    // ------------------------------------------------------------------
    // State vector (only for n <= 12)
    // ------------------------------------------------------------------

    stateVector() {
        const n = this.n;
        if (n > MAX_STATE_VECTOR_QUBITS) {
            throw new Error(`State vector enumeration not supported for ${n} qubits (max ${MAX_STATE_VECTOR_QUBITS}).`);
        }
        const probs = this.probabilities();
        const output = [];
        const totalStates = 1 << n;
        for (let b = 0; b < totalStates; b++) {
            const basisStr = b.toString(2).padStart(n, "0");
            const p = probs[basisStr] ?? 0;
            if (p > 1e-12) {
                const mag = Math.sqrt(p);
                output.push(`${mag.toFixed(3)}|${basisStr}⟩`);
            }
        }
        return output;
    }

    // ------------------------------------------------------------------
    // Registers (Bloch vectors per qubit)
    // ------------------------------------------------------------------

    registers() {
        const n = this.n;
        const result = [];
        for (let q = 0; q < n; q++) {
            const zRes = this.measurePauliOnClone(0, q);
            const xRes = this.measurePauliOnClone(1, q);
            const yRes = this.measurePauliOnClone(2, q);
            const blochZ = zRes.deterministic ? (1 - 2 * zRes.outcome) : 0;
            const blochX = xRes.deterministic ? (1 - 2 * xRes.outcome) : 0;
            const blochY = yRes.deterministic ? (1 - 2 * yRes.outcome) : 0;
            const zero = (1 + blochZ) / 2;
            const one = (1 - blochZ) / 2;
            result.push({
                qubit: q,
                zero: Math.abs(zero) < 1e-14 ? 0 : zero,
                one: Math.abs(one) < 1e-14 ? 0 : one,
                bloch: {
                    x: Math.abs(blochX) < 1e-14 ? 0 : blochX,
                    y: Math.abs(blochY) < 1e-14 ? 0 : blochY,
                    z: Math.abs(blochZ) < 1e-14 ? 0 : blochZ,
                },
            });
        }
        return result;
    }

    /**
     * Measure a Pauli on a clone of the tableau (non-destructive).
     * pauliType: 0 = Z, 1 = X, 2 = Y.
     */
    measurePauliOnClone(pauliType, q) {
        const n = this.n;
        const size = 2 * n;
        const M = new Uint8Array(this.tableau.M);
        const sign = new Uint8Array(this.tableau.sign);

        // Scan stabilizer rows for one that anticommutes.
        let antiRow = -1;
        for (let r = 0; r < n; r++) {
            let anticommutes = false;
            if (pauliType === 0) {
                anticommutes = M[r * size + q] === 1;
            }
            else if (pauliType === 1) {
                anticommutes = M[r * size + n + q] === 1;
            }
            else {
                anticommutes = M[r * size + q] !== M[r * size + n + q];
            }
            if (anticommutes) {
                antiRow = r;
                break;
            }
        }

        if (antiRow !== -1) {
            return { deterministic: false, outcome: 0 }; // random -> Bloch component is 0
        }
        else {
            // Deterministic: compute the sign.
            let resultSign = 0;
            if (pauliType === 2) {
                // Y_q: symplectic(Y_q, h_i) = h_i.x[q] XOR h_i.z[q]
                for (let i = 0; i < n; i++) {
                    const hx = M[(n + i) * size + q];
                    const hz = M[(n + i) * size + n + q];
                    const c = hx ^ hz;
                    if (c === 1 && sign[i] === 1) {
                        resultSign ^= 1;
                    }
                }
            }
            else {
                const pauliCol = pauliType === 0 ? q : n + q;
                for (let i = 0; i < n; i++) {
                    const c = M[(n + i) * size + pauliCol];
                    if (c === 1 && sign[i] === 1) {
                        resultSign ^= 1;
                    }
                }
            }
            return { deterministic: true, outcome: resultSign };
        }
    }

    // ------------------------------------------------------------------
    // Amplitudes (only for n <= 12)
    // ------------------------------------------------------------------

    amplitudes() {
        const n = this.n;
        if (n > MAX_STATE_VECTOR_QUBITS) {
            throw new Error(`Amplitude enumeration not supported for ${n} qubits (max ${MAX_STATE_VECTOR_QUBITS}).`);
        }
        const probs = this.probabilities();
        const output = [];
        const totalStates = 1 << n;
        for (let b = 0; b < totalStates; b++) {
            const basisStr = b.toString(2).padStart(n, "0");
            const p = probs[basisStr] ?? 0;
            if (p > 1e-12) {
                const mag = Math.sqrt(p);
                output.push({
                    basis: basisStr,
                    index: b,
                    real: mag,
                    imag: 0,
                    magnitude: mag,
                    probability: p,
                    phase: 0,
                    phaseDegrees: 0,
                });
            }
        }
        return output;
    }

    // ------------------------------------------------------------------
    // Checkpoint / restore
    // ------------------------------------------------------------------

    captureExecutionState(shots = 1) {
        if (!Number.isInteger(shots) || shots < 0 || shots > this.maxShots) {
            throw new Error(`Invalid snapshot shot count: must be an integer between 0 and ${this.maxShots}.`);
        }
        const probs = this.probabilities();
        const includeFullState = this.n <= MAX_STATE_VECTOR_QUBITS;
        const result = {
            shots,
            counts: this.sample(probs, shots),
            probabilities: probs,
            executionMode: "unitary",
            stateVectorAvailable: includeFullState,
            probabilitiesAreEmpirical: false,
            stateVector: includeFullState ? this.stateVector() : [],
            registers: includeFullState ? this.registers() : [],
            amplitudes: includeFullState ? this.amplitudes() : [],
            elapsedMs: 0,
        };
        return {
            checkpoint: {
                qubits: this.n,
                n: this.n,
                tableau: Uint8Array.from(this.tableau.M),
                sign: Uint8Array.from(this.tableau.sign),
                rngState: this.rng.getState?.(),
                samplingRngState: this.samplingRng.getState?.(),
            },
            result,
        };
    }

    restoreExecutionState(checkpoint) {
        if (!checkpoint ||
            !Number.isInteger(checkpoint.qubits) ||
            !checkpoint.tableau ||
            !checkpoint.sign ||
            checkpoint.tableau.length !== (2 * checkpoint.qubits) ** 2 ||
            checkpoint.sign.length !== 2 * checkpoint.qubits) {
            throw new Error("Invalid stabilizer simulator checkpoint.");
        }
        this.n = checkpoint.qubits;
        const size = 2 * this.n;
        this.tableau = new StabilizerTableau(this.n);
        this.tableau.M = Uint8Array.from(checkpoint.tableau);
        this.tableau.sign = Uint8Array.from(checkpoint.sign);
        if (checkpoint.rngState !== undefined) {
            if (!this.rng.setState) {
                throw new Error("The simulator random generator cannot restore checkpoints.");
            }
            this.rng.setState(checkpoint.rngState);
        }
        if (checkpoint.samplingRngState !== undefined) {
            if (!this.samplingRng.setState) {
                throw new Error("The simulator sampling generator cannot restore checkpoints.");
            }
            this.samplingRng.setState(checkpoint.samplingRngState);
        }
    }

    // ------------------------------------------------------------------
    // Source compilation (delegates to compiler, same as StateVectorSimulator)
    // ------------------------------------------------------------------

    async run(source, shots = 1024, languageId) {
        const ir = await this.compile(source, languageId);
        return this.runIR(ir, shots);
    }

    async compile(source, languageId) {
        if (languageId && this.registry.has(languageId)) {
            const adapter = this.registry.get(languageId);
            if (adapter) {
                return (await adapter.compile(source)).ir;
            }
        }
        const detected = this.registry.detectByContent(source);
        if (detected) {
            return (await detected.compile(source)).ir;
        }
        return (await this.compiler.analyze(source)).ir;
    }

    async stop() {
        this.cancelled = true;
    }
}

exports.StabilizerSimulator = StabilizerSimulator;
