"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.DensityMatrixSimulator = exports.DEFAULT_DENSITY_MATRIX_MEMORY_BUDGET_MB = exports.MAX_DENSITY_MATRIX_QUBITS = exports.SUPPORTED_DENSITY_MATRIX_OPCODES = void 0;
const NoiseModel_1 = require("./noise/NoiseModel");

/**
 * Maximum qubits for density-matrix simulation.
 *
 * Density-matrix storage is 16 * 4^n bytes (two Float64Arrays of length 4^n).
 * At 10 qubits: ~16 MB per array, ~32 MB total. At 12 qubits: ~256 MB per
 * array, ~512 MB total. A conservative default of 10 qubits keeps peak memory
 * (state vector + checkpoint copy) under ~64 MB.
 */
const MAX_DENSITY_MATRIX_QUBITS = 10;
const DEFAULT_DENSITY_MATRIX_MEMORY_BUDGET_MB = 256;
const BYTES_PER_AMPLITUDE = 16; // 2 Float64 values (real + imaginary) per complex matrix element

/**
 * Supported gate opcodes for the density-matrix engine.
 * All 19 opcodes from StateVectorSimulator are supported as unitary gates
 * (measurement and reset are handled as quantum channels).
 */
const SUPPORTED_DENSITY_MATRIX_OPCODES = [
    "h", "x", "y", "z", "s", "t", "sdg", "tdg",
    "rx", "ry", "rz", "u1", "u3",
    "cx", "cz", "ccx", "swap",
    "measure", "reset",
];

class DensityMatrixSimulator {
    /**
     * Density-matrix quantum simulator.
     *
     * Represents quantum states as density matrices ρ (2^n × 2^n complex
     * matrices), supporting mixed states, unitary evolution, projective
     * measurement, reset, and quantum channels.
     *
     * State representation: two Float64Arrays `real` and `imaginary` of
     * length 4^n, where element ρ[i][j] is stored at index i * dim + j
     * (dim = 2^n).
     *
     * @param {Object} options - Constructor options.
     * @param {number} [options.maxQubits=10] - Maximum qubits (conservative
     *   due to 4^n memory scaling).
     * @param {number} [options.maxOperations=1000] - Maximum circuit operations.
     * @param {number} [options.maxShots=10000] - Maximum shots per run.
     * @param {number} [options.memoryBudgetMB=256] - Memory budget in MB.
     * @param {number} [options.maxResultAmplitudes=1<<20] - Max amplitudes
     *   to materialize in result objects.
     * @param {Function|Object} [options.rng] - Custom random number generator.
     * @param {number} [options.seed] - Seed for deterministic RNG.
     */
    constructor(compiler, registry, options = {}) {
        // Accept (compiler, registry, options) signature for compatibility
        // with StateVectorSimulator and EngineRegistry.createEngine.
        if (options === undefined && compiler !== undefined && typeof compiler === 'object' && compiler !== null && !Array.isArray(compiler)) {
            // Called as new DensityMatrixSimulator(options)
            options = compiler;
            compiler = undefined;
            registry = undefined;
        }
        this.maxQubits = options?.maxQubits ?? MAX_DENSITY_MATRIX_QUBITS;
        this.maxOperations = options?.maxOperations ?? 1000;
        this.maxShots = options?.maxShots ?? 10000;
        this.memoryBudgetMB = options?.memoryBudgetMB ?? DEFAULT_DENSITY_MATRIX_MEMORY_BUDGET_MB;
        this.maxResultAmplitudes = options?.maxResultAmplitudes ?? 1 << 20;
        this.cancelled = false;
        this.real = new Float64Array();
        this.imaginary = new Float64Array();
        this.qubits = 0;
        this.dim = 1; // 2^qubits
        this.size = 1; // 4^qubits = dim * dim
        this.rng = Math.random;
        this.samplingRng = Math.random;

        if (options?.rng) {
            this.rng = options.rng;
            this.samplingRng = options.rng;
        } else if (options?.seed != null) {
            this.rng = DensityMatrixSimulator.createMulberry32(options.seed);
            this.samplingRng = DensityMatrixSimulator.createMulberry32(options.seed ^ 0x9E3779B9);
        }
    }

    // ------------------------------------------------------------------
    // Pseudo-random number generation (Mulberry32, same as StateVectorSimulator)
    // ------------------------------------------------------------------

    /**
     * Create a seeded Mulberry32 PRNG (32-bit, deterministic, reproducible).
     * Same algorithm as StateVectorSimulator.createMulberry32.
     */
    static createMulberry32(seed) {
        let s = seed >>> 0;
        const random = () => {
            s = (s + 0x6d2b79f5) >>> 0;
            let t = Math.imul(s ^ (s >>> 15), 1 | s);
            t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
        random.getState = () => s;
        random.setState = (state) => { s = state >>> 0; };
        return random;
    }

    setSeed(seed) {
        if (seed === null) {
            this.rng = Math.random;
            this.samplingRng = Math.random;
        } else {
            this.rng = DensityMatrixSimulator.createMulberry32(seed);
            this.samplingRng = DensityMatrixSimulator.createMulberry32(seed ^ 0x9E3779B9);
        }
    }

    // ------------------------------------------------------------------
    // Memory estimation
    // ------------------------------------------------------------------

    /**
     * Estimate memory required for a density matrix of the given qubit count.
     *
     * Density matrix is 2^n × 2^n complex = 4^n complex elements.
     * Each complex element = 2 Float64 values = 16 bytes.
     *
     * Peak simultaneous memory during runIR() with checkpointing:
     *   state vector (16 * 4^n) + checkpoint copy (16 * 4^n) + result overhead
     *
     * @param {number} qubits - Number of qubits (1 to MAX_DENSITY_MATRIX_QUBITS).
     * @returns {Object} Memory estimate in bytes and MB.
     */
    static estimateMemoryMB(qubits) {
        if (!Number.isInteger(qubits) || qubits < 1) {
            throw new Error("Qubit count must be a positive integer.");
        }
        if (qubits > 30) {
            throw new Error(`Qubit count ${qubits} would cause integer overflow in density-matrix sizing.`);
        }
        if (qubits > MAX_DENSITY_MATRIX_QUBITS) {
            throw new Error(`Qubit count ${qubits} exceeds the maximum supported limit of ${MAX_DENSITY_MATRIX_QUBITS}.`);
        }
        const dim = 1 << qubits;
        const size = dim * dim; // 4^qubits complex elements
        const stateVectorBytes = size * BYTES_PER_AMPLITUDE;
        const checkpointBytes = size * BYTES_PER_AMPLITUDE;
        const peakBytes = stateVectorBytes + checkpointBytes;
        return {
            qubits,
            dim,
            size,
            stateVectorBytes,
            stateVectorMB: stateVectorBytes / (1024 * 1024),
            checkpointBytes,
            checkpointMB: checkpointBytes / (1024 * 1024),
            peakBytes,
            peakMB: peakBytes / (1024 * 1024),
        };
    }

    // ------------------------------------------------------------------
    // Initialization
    // ------------------------------------------------------------------

    /**
     * Initialize the density matrix to |0...0⟩⟨0...0| (pure ground state).
     * ρ[0][0] = 1, all other elements 0.
     *
     * @param {number} qubits - Number of qubits.
     */
    initialize(qubits) {
        if (!Number.isInteger(qubits) || qubits < 1 || qubits > this.maxQubits) {
            throw new Error(`Density-matrix simulation supports 1–${this.maxQubits} qubits.`);
        }
        const memoryEstimate = DensityMatrixSimulator.estimateMemoryMB(qubits);
        if (memoryEstimate.peakMB > this.memoryBudgetMB) {
            throw new Error(
                `Requested ${qubits} qubits requires approximately ${memoryEstimate.peakMB.toFixed(1)} MB ` +
                `of peak memory (state vector: ${memoryEstimate.stateVectorMB.toFixed(1)} MB, ` +
                `checkpoint copy: ${memoryEstimate.checkpointMB.toFixed(1)} MB) ` +
                `which exceeds the memory budget of ${this.memoryBudgetMB} MB. ` +
                `Reduce qubit count or increase memoryBudgetMB.`
            );
        }
        this.qubits = qubits;
        this.dim = 1 << qubits;
        this.size = this.dim * this.dim;
        this.real = new Float64Array(this.size);
        this.imaginary = new Float64Array(this.size);
        // ρ[0][0] = 1 (index 0 * dim + 0 = 0)
        this.real[0] = 1;
    }

    // ------------------------------------------------------------------
    // Complex arithmetic helpers
    // ------------------------------------------------------------------

    /**
     * Complex multiply: (ar + ai*i) * (br + bi*i) = (cr + ci*i).
     * Returns [cr, ci].
     */
    static cmul(ar, ai, br, bi) {
        return [ar * br - ai * bi, ar * bi + ai * br];
    }

    // ------------------------------------------------------------------
    // Gate application: ρ → UρU†
    // ------------------------------------------------------------------

    /**
     * Apply a single-qubit unitary gate to the density matrix.
     *
     * For qubit q, we iterate over all pairs (i0, j0) where bit q of i0 and j0
     * is 0, forming the 2×2 block:
     *   [ρ[i0][j0], ρ[i0][j1]]
     *   [ρ[i1][j0], ρ[i1][j1]]
     * where i1 = i0 | bit, j1 = j0 | bit.
     *
     * We compute new_block = U @ block @ U† using a two-step decomposition:
     *   temp = U @ block   (left multiply)
     *   new  = temp @ U†   (right multiply)
     *
     * @param {number} qubit - Target qubit index.
     * @param {number[]} u00 - U[0][0] as [real, imag].
     * @param {number[]} u01 - U[0][1] as [real, imag].
     * @param {number[]} u10 - U[1][0] as [real, imag].
     * @param {number[]} u11 - U[1][1] as [real, imag].
     */
    single(qubit, u00, u01, u10, u11) {
        const bit = 1 << qubit;
        const dim = this.dim;
        const size = this.size;

        // Conjugates of U elements for U†
        const cu00 = [u00[0], -u00[1]];
        const cu01 = [u01[0], -u01[1]];
        const cu10 = [u10[0], -u10[1]];
        const cu11 = [u11[0], -u11[1]];

        // Temporary array for left multiplication: temp = U @ ρ
        // Full dim × dim array to avoid indexing bugs.
        const tempReal = new Float64Array(size);
        const tempImag = new Float64Array(size);

        // Step 1: temp = U @ ρ (left multiply by U on qubit q)
        // For each column j and each row i0 where bit q of i0 is 0:
        //   temp[i0][j] = u00 * ρ[i0][j] + u01 * ρ[i1][j]
        //   temp[i1][j] = u10 * ρ[i0][j] + u11 * ρ[i1][j]
        //   where i1 = i0 | bit
        for (let j = 0; j < dim; j++) {
            for (let i0 = 0; i0 < dim; i0++) {
                if (i0 & bit) continue;
                const i1 = i0 | bit;
                const i0Row = i0 * dim;
                const i1Row = i1 * dim;

                const t0 = DensityMatrixSimulator.cmul(u00[0], u00[1], this.real[i0Row + j], this.imaginary[i0Row + j]);
                const t1 = DensityMatrixSimulator.cmul(u01[0], u01[1], this.real[i1Row + j], this.imaginary[i1Row + j]);
                tempReal[i0Row + j] = t0[0] + t1[0];
                tempImag[i0Row + j] = t0[1] + t1[1];

                const t2 = DensityMatrixSimulator.cmul(u10[0], u10[1], this.real[i0Row + j], this.imaginary[i0Row + j]);
                const t3 = DensityMatrixSimulator.cmul(u11[0], u11[1], this.real[i1Row + j], this.imaginary[i1Row + j]);
                tempReal[i1Row + j] = t2[0] + t3[0];
                tempImag[i1Row + j] = t2[1] + t3[1];
            }
        }

        // Step 2: new_ρ = temp @ U† (right multiply by U† on qubit q)
        // For each row i and each column pair (j0, j1) where bit q of j0 is 0:
        //   new_ρ[i][j0] = temp[i][j0] * conj(u00) + temp[i][j1] * conj(u01)
        //   new_ρ[i][j1] = temp[i][j0] * conj(u10) + temp[i][j1] * conj(u11)
        const newReal = new Float64Array(size);
        const newImag = new Float64Array(size);

        for (let i = 0; i < dim; i++) {
            const iRow = i * dim;
            for (let j0 = 0; j0 < dim; j0++) {
                if (j0 & bit) continue;
                const j1 = j0 | bit;

                const tr0 = tempReal[iRow + j0];
                const ti0 = tempImag[iRow + j0];
                const tr1 = tempReal[iRow + j1];
                const ti1 = tempImag[iRow + j1];

                const c0 = DensityMatrixSimulator.cmul(tr0, ti0, cu00[0], cu00[1]);
                const c1 = DensityMatrixSimulator.cmul(tr1, ti1, cu01[0], cu01[1]);
                newReal[iRow + j0] = c0[0] + c1[0];
                newImag[iRow + j0] = c0[1] + c1[1];

                const c2 = DensityMatrixSimulator.cmul(tr0, ti0, cu10[0], cu10[1]);
                const c3 = DensityMatrixSimulator.cmul(tr1, ti1, cu11[0], cu11[1]);
                newReal[iRow + j1] = c2[0] + c3[0];
                newImag[iRow + j1] = c2[1] + c3[1];
            }
        }

        this.real = newReal;
        this.imaginary = newImag;
    }

    // ------------------------------------------------------------------
    // Two-qubit gates: CNOT and CZ
    // ------------------------------------------------------------------

    /**
     * Apply CNOT (controlled-X) to the density matrix.
     * CNOT is a permutation: ρ'[i][j] = ρ[CNOT(i)][CNOT(j)].
     * Control flips target when control = 1.
     *
     * @param {number} control - Control qubit index.
     * @param {number} target - Target qubit index.
     */
    controlledX(control, target) {
        const bitC = 1 << control;
        const bitT = 1 << target;
        const dim = this.dim;
        const size = this.size;

        const newReal = new Float64Array(size);
        const newImag = new Float64Array(size);

        for (let i = 0; i < dim; i++) {
            const ci = (i & bitC) ? (i ^ bitT) : i;
            const iRow = ci * dim;
            for (let j = 0; j < dim; j++) {
                const cj = (j & bitC) ? (j ^ bitT) : j;
                newReal[i * dim + j] = this.real[iRow + cj];
                newImag[i * dim + j] = this.imaginary[iRow + cj];
            }
        }

        this.real = newReal;
        this.imaginary = newImag;
    }

    /**
     * Apply CZ (controlled-Z) to the density matrix.
     * CZ applies phase -1 to |11⟩: ρ'[i][j] = ρ[i][j] * phase[i] * phase[j]
     * where phase[k] = -1 if both control and target bits of k are 1, else 1.
     *
     * @param {number} control - Control qubit index.
     * @param {number} target - Target qubit index.
     */
    controlledZ(control, target) {
        const bitC = 1 << control;
        const bitT = 1 << target;
        const dim = this.dim;
        const size = this.size;

        const newReal = new Float64Array(size);
        const newImag = new Float64Array(size);

        for (let i = 0; i < dim; i++) {
            const pi = (i & bitC) && (i & bitT) ? -1 : 1;
            const iRow = i * dim;
            for (let j = 0; j < dim; j++) {
                const pj = (j & bitC) && (j & bitT) ? -1 : 1;
                const p = pi * pj;
                newReal[i * dim + j] = p * this.real[iRow + j];
                newImag[i * dim + j] = p * this.imaginary[iRow + j];
            }
        }

        this.real = newReal;
        this.imaginary = newImag;
    }

    /**
     * Apply CCX (Toffoli) to the density matrix.
     * CCX is a permutation: ρ'[i][j] = ρ[CCX(i)][CCX(j)].
     * Target flips when both controls = 1.
     *
     * @param {number} control0 - First control qubit index.
     * @param {number} control1 - Second control qubit index.
     * @param {number} target - Target qubit index.
     */
    toffoli(control0, control1, target) {
        const bitC0 = 1 << control0;
        const bitC1 = 1 << control1;
        const bitT = 1 << target;
        const dim = this.dim;
        const size = this.size;

        const newReal = new Float64Array(size);
        const newImag = new Float64Array(size);

        for (let i = 0; i < dim; i++) {
            const ci = (i & bitC0) && (i & bitC1) ? (i ^ bitT) : i;
            const iRow = ci * dim;
            for (let j = 0; j < dim; j++) {
                const cj = (j & bitC0) && (j & bitC1) ? (j ^ bitT) : j;
                newReal[i * dim + j] = this.real[iRow + cj];
                newImag[i * dim + j] = this.imaginary[iRow + cj];
            }
        }

        this.real = newReal;
        this.imaginary = newImag;
    }

    /**
     * Apply SWAP to the density matrix.
     * SWAP exchanges two qubits: ρ'[i][j] = ρ[SWAP(i)][SWAP(j)].
     *
     * @param {number} a - First qubit index.
     * @param {number} b - Second qubit index.
     */
    swap(a, b) {
        const bitA = 1 << a;
        const bitB = 1 << b;
        const dim = this.dim;
        const size = this.size;

        const newReal = new Float64Array(size);
        const newImag = new Float64Array(size);

        for (let i = 0; i < dim; i++) {
            const bitAi = i & bitA;
            const bitBi = i & bitB;
            let ci = i;
            if (bitAi && !bitBi) ci = i ^ bitA ^ bitB;
            else if (!bitAi && bitBi) ci = i ^ bitA ^ bitB;
            const iRow = ci * dim;
            for (let j = 0; j < dim; j++) {
                const bitAj = j & bitA;
                const bitBj = j & bitB;
                let cj = j;
                if (bitAj && !bitBj) cj = j ^ bitA ^ bitB;
                else if (!bitAj && bitBj) cj = j ^ bitA ^ bitB;
                newReal[i * dim + j] = this.real[iRow + cj];
                newImag[i * dim + j] = this.imaginary[iRow + cj];
            }
        }

        this.real = newReal;
        this.imaginary = newImag;
    }

    // ------------------------------------------------------------------
    // Gate dispatcher
    // ------------------------------------------------------------------

    apply(operation) {
        const [a, b, c] = operation.targets;
        const params = operation.params ?? [];

        switch (operation.opcode) {
            case "h":
                this.single(a, [Math.SQRT1_2, 0], [Math.SQRT1_2, 0], [Math.SQRT1_2, 0], [-Math.SQRT1_2, 0]);
                break;
            case "x":
                this.single(a, [0, 0], [1, 0], [1, 0], [0, 0]);
                break;
            case "y":
                this.single(a, [0, 0], [0, -1], [0, 1], [0, 0]);
                break;
            case "z":
                this.single(a, [1, 0], [0, 0], [0, 0], [-1, 0]);
                break;
            case "s":
                this.single(a, [1, 0], [0, 0], [0, 0], [0, 1]);
                break;
            case "sdg":
                this.single(a, [1, 0], [0, 0], [0, 0], [0, -1]);
                break;
            case "t":
                this.single(a, [1, 0], [0, 0], [0, 0], [Math.SQRT1_2, Math.SQRT1_2]);
                break;
            case "tdg":
                this.single(a, [1, 0], [0, 0], [0, 0], [Math.SQRT1_2, -Math.SQRT1_2]);
                break;
            case "rx": {
                const theta = params[0] ?? 0;
                const c2 = Math.cos(theta / 2);
                const s2 = Math.sin(theta / 2);
                this.single(a, [c2, 0], [0, -s2], [0, -s2], [c2, 0]);
                break;
            }
            case "ry": {
                const theta = params[0] ?? 0;
                const c2 = Math.cos(theta / 2);
                const s2 = Math.sin(theta / 2);
                this.single(a, [c2, 0], [-s2, 0], [s2, 0], [c2, 0]);
                break;
            }
            case "rz": {
                const theta = params[0] ?? 0;
                const ch = Math.cos(theta / 2);
                const sh = Math.sin(theta / 2);
                this.single(a, [ch, -sh], [0, 0], [0, 0], [ch, sh]);
                break;
            }
            case "u1": {
                const lambda = params[0] ?? 0;
                this.single(a, [1, 0], [0, 0], [0, 0], [Math.cos(lambda), Math.sin(lambda)]);
                break;
            }
            case "u3": {
                const theta = params[0] ?? 0;
                const phi = params[1] ?? 0;
                const lambda = params[2] ?? 0;
                const c2 = Math.cos(theta / 2);
                const s2 = Math.sin(theta / 2);
                const m00 = [c2, 0];
                const m01 = [-s2 * Math.cos(lambda), -s2 * Math.sin(lambda)];
                const m10 = [s2 * Math.cos(phi), s2 * Math.sin(phi)];
                const m11 = [c2 * Math.cos(phi + lambda), c2 * Math.sin(phi + lambda)];
                this.single(a, m00, m01, m10, m11);
                break;
            }
            case "cx":
                this.controlledX(operation.controls[0] ?? a, operation.targets[operation.controls.length ? 0 : 1] ?? b);
                break;
            case "cz":
                this.controlledZ(operation.controls[0] ?? a, operation.targets[operation.controls.length ? 0 : 1] ?? b);
                break;
            case "ccx":
                this.toffoli(
                    operation.controls[0] ?? a,
                    operation.controls[1] ?? (operation.targets[1] ?? b),
                    operation.controls.length >= 2 ? operation.targets[0] : (operation.targets[2] ?? c)
                );
                break;
            case "swap":
                this.swap(a, b);
                break;
            case "reset":
                this.reset(a);
                break;
            case "measure":
                if (operation.targets.length !== 1 || (operation.controls && operation.controls.length !== 0)) {
                    throw new Error("Measurement operation must target exactly one qubit with no controls.");
                }
                this.measureNow(a);
                break;
            default:
                throw new Error(`Unsupported or invalid operation opcode: '${operation.opcode}'.`);
        }
    }

    // ------------------------------------------------------------------
    // Measurement and reset (quantum channels)
    // ------------------------------------------------------------------

    /**
     * Projective measurement of a single qubit in the computational basis.
     *
     * P(0) = Σ_i ρ[i][i] where bit q of i = 0
     * P(1) = Σ_i ρ[i][i] where bit q of i = 1
     *
     * After outcome b: ρ'[i][j] = ρ[i][j] / P(b) if bit q of i = b and bit q of j = b, else 0.
     *
     * @param {number} qubit - Qubit to measure.
     * @returns {number} Measurement outcome (0 or 1).
     */
    measureNow(qubit) {
        const bit = 1 << qubit;
        const dim = this.dim;

        // Compute P(0) and P(1) from diagonal elements
        let p0 = 0;
        let p1 = 0;
        for (let i = 0; i < dim; i++) {
            const p = this.real[i * dim + i];
            if (i & bit) p1 += p;
            else p0 += p;
        }

        // Sample outcome
        const result = this.rng() < p0 ? 0 : 1;
        const pOutcome = result === 0 ? p0 : p1;

        // Collapse: project onto outcome subspace and renormalize.
        // ρ'[i][j] = ρ[i][j] / P(b) if bit q of i = b and bit q of j = b, else 0.
        if (pOutcome > 1e-30) {
            const scale = 1 / pOutcome;
            for (let i = 0; i < dim; i++) {
                const keepI = (i & bit) === result;
                const iRow = i * dim;
                for (let j = 0; j < dim; j++) {
                    if (keepI && (j & bit) === result) {
                        this.real[iRow + j] *= scale;
                        this.imaginary[iRow + j] *= scale;
                    } else {
                        this.real[iRow + j] = 0;
                        this.imaginary[iRow + j] = 0;
                    }
                }
            }
        } else {
            // Probability ~0: set to |result⟩⟨result|
            for (let i = 0; i < dim; i++) {
                const iRow = i * dim;
                for (let j = 0; j < dim; j++) {
                    this.real[iRow + j] = 0;
                    this.imaginary[iRow + j] = 0;
                }
            }
            const idx = result * dim + result;
            this.real[idx] = 1;
        }
        return result;
    }

    /**
     * Apply reset to a single qubit: ρ → |0⟩⟨0|_q ⊗ Tr_q(ρ).
     *
     * Equivalent to: measure qubit q, then apply X if outcome was 1.
     * Result: ρ'[i][j] = ρ[i_q0][j_q0] + ρ[i_q1][j_q1] if bit q of i = 0 and bit q of j = 0,
     *           0 otherwise.
     *
     * @param {number} qubit - Qubit to reset.
     */
    reset(qubit) {
        const bit = 1 << qubit;
        const dim = this.dim;
        const size = this.size;

        const newReal = new Float64Array(size);
        const newImag = new Float64Array(size);

        for (let i = 0; i < dim; i++) {
            if (i & bit) continue; // bit q of i = 1: row is all zero after reset
            const i0 = i; // bit q = 0
            const i1 = i | bit; // bit q = 1
            const i0Row = i0 * dim;
            const i1Row = i1 * dim;
            for (let j = 0; j < dim; j++) {
                if (j & bit) continue; // bit q of j = 1: col is all zero after reset
                const j0 = j;
                const j1 = j | bit;
                // ρ'[i0][j0] = ρ[i0][j0] + ρ[i1][j1]
                newReal[i0Row + j0] = this.real[i0Row + j0] + this.real[i1Row + j1];
                newImag[i0Row + j0] = this.imaginary[i0Row + j0] + this.imaginary[i1Row + j1];
            }
        }

        this.real = newReal;
        this.imaginary = newImag;
    }

    // ------------------------------------------------------------------
    // Probability and sampling
    // ------------------------------------------------------------------

    /**
     * Compute Born-rule probabilities from the density matrix diagonal.
     * P(basis i) = ρ[i][i] (must be real and non-negative).
     *
     * @returns {Object} Mapping from basis string to probability.
     */
    probabilities() {
        const result = {};
        const dim = this.dim;
        for (let i = 0; i < dim; i++) {
            const val = this.real[i * dim + i];
            if (val > 1e-12) {
                result[i.toString(2).padStart(this.qubits, "0")] = val;
            }
        }
        return result;
    }

    sample(probabilities, shots) {
        return this.sampleWith(probabilities, shots, this.samplingRng);
    }

    sampleWith(probabilities, shots, random) {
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

    // ------------------------------------------------------------------
    // State inspection
    // ------------------------------------------------------------------

    /**
     * Return density matrix diagonal elements as "amplitudes" for inspection.
     * For a density matrix, the diagonal gives probabilities; off-diagonal
     * elements encode coherences. We return the diagonal as (real, imag) pairs
     * where imag should be ~0 for a valid density matrix.
     *
     * @returns {Array} Array of { basis, index, real, imag, magnitude, probability, phase, phaseDegrees }.
     */
    amplitudes() {
        const output = [];
        const dim = this.dim;
        for (let i = 0; i < dim; i++) {
            const r = this.real[i * dim + i];
            const im = this.imaginary[i * dim + i];
            if (Math.abs(r) > 1e-12 || Math.abs(im) > 1e-12) {
                const magnitude = Math.hypot(r, im);
                const phase = Math.atan2(im, r);
                output.push({
                    basis: i.toString(2).padStart(this.qubits, "0"),
                    index: i,
                    real: r,
                    imag: im,
                    magnitude,
                    probability: magnitude ** 2,
                    phase,
                    phaseDegrees: (phase * 180) / Math.PI,
                });
            }
        }
        return output;
    }

    /**
     * Compute reduced density matrix and Bloch vector for a single qubit.
     * Traces out all other qubits.
     *
     * @param {number} qubit - Qubit index.
     * @returns {Object} { qubit, zero, one, bloch: { x, y, z } }.
     */
    registerBloch(qubit) {
        const bit = 1 << qubit;
        const dim = this.dim;

        // Compute reduced 2×2 density matrix for this qubit:
        // ρ_q[0][0] = Σ_{k: bit q of k = 0} ρ[k][k]
        // ρ_q[1][1] = Σ_{k: bit q of k = 1} ρ[k][k]
        // ρ_q[0][1] = Σ_{k: bit q of k = 0} ρ[k][k | bit]
        let r00 = 0, r11 = 0, r01r = 0, r01i = 0;

        for (let k = 0; k < dim; k++) {
            if (k & bit) {
                // k has bit q = 1: contributes to ρ_q[1][1]
                r11 += this.real[k * dim + k];
            } else {
                // k has bit q = 0: contributes to ρ_q[0][0] and ρ_q[0][1]
                r00 += this.real[k * dim + k];
                const k1 = k | bit;
                r01r += this.real[k * dim + k1];
                r01i += this.imaginary[k * dim + k1];
            }
        }

        // Bloch vector:
        // x = 2 * Re(ρ_q[0][1])
        // y = -2 * Im(ρ_q[0][1])
        // z = ρ_q[0][0] - ρ_q[1][1]
        const x = 2 * r01r;
        const y = -2 * r01i;
        const z = r00 - r11;

        const EPS = 1e-14;
        return {
            qubit,
            zero: Math.abs(r00) < EPS ? 0 : r00,
            one: Math.abs(r11) < EPS ? 0 : r11,
            bloch: {
                x: Math.abs(x) < EPS ? 0 : x,
                y: Math.abs(y) < EPS ? 0 : y,
                z: Math.abs(z) < EPS ? 0 : z,
            },
        };
    }

    registers() {
        return Array.from({ length: this.qubits }, (_, qubit) => this.registerBloch(qubit));
    }

    // ------------------------------------------------------------------
    // Checkpoint and restore
    // ------------------------------------------------------------------

    /**
     * Capture the current execution state for checkpoint/restore.
     *
     * Stores independent Float64Array copies of the density matrix in external
     * memory (ArrayBuffer), avoiding V8 heap OOM for large matrices.
     *
     * @param {number} shots - Snapshot shot count (for API compatibility).
     * @returns {Object} { checkpoint, result }.
     */
    captureExecutionState(shots = 1) {
        if (!Number.isInteger(shots) || shots < 0 || shots > this.maxShots) {
            throw new Error(`Invalid snapshot shot count: must be an integer between 0 and ${this.maxShots}.`);
        }
        const probabilities = this.probabilities();
        const includeFullState = this.size <= this.maxResultAmplitudes;
        const result = {
            shots,
            counts: this.sampleWith(probabilities, shots, this.samplingRng),
            probabilities,
            executionMode: "unitary",
            stateVectorAvailable: false,
            probabilitiesAreEmpirical: false,
            stateVector: includeFullState ? this.stateVector() : [],
            registers: includeFullState ? this.registers() : [],
            amplitudes: includeFullState ? this.amplitudes() : [],
            elapsedMs: 0,
        };

        const checkpointEstimate = DensityMatrixSimulator.estimateMemoryMB(this.qubits);
        const checkpointOnlyMB = checkpointEstimate.checkpointMB;
        if (checkpointOnlyMB > this.memoryBudgetMB) {
            throw new Error(
                `Checkpoint for ${this.qubits} qubits requires approximately ${checkpointOnlyMB.toFixed(1)} MB ` +
                `of external memory, which exceeds the memory budget of ${this.memoryBudgetMB} MB. ` +
                `Reduce qubit count or increase memoryBudgetMB.`
            );
        }

        return {
            checkpoint: {
                qubits: this.qubits,
                dim: this.dim,
                real: Float64Array.from(this.real),
                imaginary: Float64Array.from(this.imaginary),
                rngState: this.rng.getState?.(),
                samplingRngState: this.samplingRng.getState?.(),
            },
            result,
        };
    }

    /**
     * Restore execution state from a checkpoint.
     *
     * Accepts checkpoints with Float64Array or plain Array storage for
     * `real` and `imaginary`.
     *
     * @param {Object} checkpoint - Checkpoint object from captureExecutionState.
     */
    restoreExecutionState(checkpoint) {
        if (!checkpoint ||
            !Number.isInteger(checkpoint.qubits) ||
            !checkpoint.real ||
            !checkpoint.imaginary ||
            checkpoint.real.length !== checkpoint.imaginary.length ||
            checkpoint.real.length !== (1 << checkpoint.qubits) ** 2) {
            throw new Error("Invalid simulator execution checkpoint.");
        }

        this.qubits = checkpoint.qubits;
        this.dim = checkpoint.dim ?? (1 << this.qubits);
        this.size = this.dim * this.dim;

        this.real = Float64Array.from(checkpoint.real);
        this.imaginary = Float64Array.from(checkpoint.imaginary);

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
    // State vector representation (for density matrix, diagonal only)
    // ------------------------------------------------------------------

    stateVector() {
        const output = [];
        const dim = this.dim;
        for (let i = 0; i < dim; i++) {
            const r = this.real[i * dim + i];
            const im = this.imaginary[i * dim + i];
            if (Math.abs(r) > 1e-12 || Math.abs(im) > 1e-12) {
                output.push(`${r < 0 ? "− " : ""}${this.format(Math.abs(r))}${im < 0 ? " − " : " + "}${this.format(Math.abs(im))}i|${i.toString(2).padStart(this.qubits, "0")}⟩`);
            }
        }
        return output;
    }

    format(value) {
        return Math.abs(value).toFixed(3);
    }

    // ------------------------------------------------------------------
    // Gate capability and limits
    // ------------------------------------------------------------------

    assertQubit(qubit) {
        if (!Number.isInteger(qubit) || qubit < 0 || qubit >= this.qubits) {
            throw new Error(`Invalid qubit index ${qubit}.`);
        }
    }

    supportsGate(opcode) {
        return SUPPORTED_DENSITY_MATRIX_OPCODES.includes(opcode);
    }

    getLimits() {
        return {
            maxQubits: this.maxQubits,
            maxOperations: this.maxOperations,
            maxShots: this.maxShots,
            engineType: "density-matrix",
            memoryBudgetMB: this.memoryBudgetMB,
            maxResultAmplitudes: this.maxResultAmplitudes,
        };
    }

    // ------------------------------------------------------------------
    // Main execution entry point
    // ------------------------------------------------------------------

    async runIR(ir, shots = 1024, options = {}) {
        if (!Number.isInteger(ir.qubits) || ir.qubits < 1 || ir.qubits > this.maxQubits) {
            throw new Error(`Density-matrix simulation supports 1–${this.maxQubits} qubits.`);
        }
        const memoryEstimate = DensityMatrixSimulator.estimateMemoryMB(ir.qubits);
        if (memoryEstimate.peakMB > this.memoryBudgetMB) {
            throw new Error(
                `Requested ${ir.qubits} qubits requires approximately ${memoryEstimate.peakMB.toFixed(1)} MB ` +
                `of peak memory (state vector: ${memoryEstimate.stateVectorMB.toFixed(1)} MB, ` +
                `checkpoint copy: ${memoryEstimate.checkpointMB.toFixed(1)} MB) ` +
                `which exceeds the memory budget of ${this.memoryBudgetMB} MB. ` +
                `Reduce qubit count or increase memoryBudgetMB.`
            );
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

        // Parse and validate noise model configuration.
        const noiseModelSpec = this._parseNoiseModel(options.noiseModel, ir.operations);

        this.cancelled = false;
        const started = performance.now();

        for (const operation of ir.operations) {
            if (!this.supportsGate(operation.opcode)) {
                throw new Error(`Unsupported or invalid operation opcode: '${operation.opcode}'.`);
            }
        }

        this.initialize(ir.qubits);

        for (const operation of ir.operations) {
            if (this.cancelled) throw new Error("Simulation stopped.");
            this.apply(operation);
            this._applyNoiseModels(operation, noiseModelSpec);
        }

        const probabilities = this.probabilities();
        const counts = this.sample(probabilities, shots);
        const includeFullState = this.size <= this.maxResultAmplitudes;
        return {
            shots,
            counts,
            probabilities,
            executionMode: "unitary",
            stateVectorAvailable: false,
            probabilitiesAreEmpirical: false,
            stateVector: includeFullState ? this.stateVector() : [],
            registers: includeFullState ? this.registers() : [],
            amplitudes: includeFullState ? this.amplitudes() : [],
            elapsedMs: Math.round(performance.now() - started),
        };
    }

    /**
     * Parse and validate the noise model option for runIR.
     *
     * Accepts:
     *   - undefined: No noise applied.
     *   - A NoiseModel instance: Applied to all gates on all qubits.
     *   - An array of { gate, noiseModel, qubits? } specs:
     *       gate: Gate opcode string (e.g., "h", "cx").
     *       noiseModel: NoiseModel instance.
     *       qubits: Optional array of qubit indices; if omitted, applies to all qubits.
     *
     * @param {Object|Array|null} noiseModel - Noise model configuration.
     * @param {Array} operations - Circuit operations (for gate validation).
     * @returns {Array<{noiseModel: NoiseModel, gate: string|null, qubits: number[]|null>}>
     *   Normalized noise model specs.
     * @throws {Error} If noise model is invalid.
     */
    _parseNoiseModel(noiseModel, operations) {
        if (noiseModel === undefined || noiseModel === null) {
            return [];
        }

        // Single NoiseModel instance: apply to all gates on all qubits.
        if (noiseModel instanceof NoiseModel_1.NoiseModel) {
            return [{
                noiseModel,
                gate: null,
                qubits: null,
            }];
        }

        // Array of noise model specs.
        if (Array.isArray(noiseModel)) {
            const specs = [];
            for (const spec of noiseModel) {
                if (!spec || typeof spec !== "object") {
                    throw new Error("Noise model spec must be an object with 'noiseModel' property.");
                }
                if (!(spec.noiseModel instanceof NoiseModel_1.NoiseModel)) {
                    throw new Error("Noise model spec 'noiseModel' must be a NoiseModel instance.");
                }
                specs.push({
                    noiseModel: spec.noiseModel,
                    gate: spec.gate ?? null,
                    qubits: spec.qubits ?? null,
                });
            }
            return specs;
        }

        throw new Error("noiseModel must be a NoiseModel instance or an array of noise model specs.");
    }

    /**
     * Apply noise models matching the given operation.
     *
     * @param {Object} operation - The gate operation that was just applied.
     * @param {Array} noiseModelSpecs - Normalized noise model specs.
     */
    _applyNoiseModels(operation, noiseModelSpecs) {
        if (noiseModelSpecs.length === 0) return;

        for (const spec of noiseModelSpecs) {
            // Check if this noise model applies to the current operation.
            if (spec.gate !== null && spec.gate !== operation.opcode) continue;

            // Determine target qubits.
            let targetQubits;
            if (spec.qubits !== null) {
                targetQubits = spec.qubits;
            } else {
                // Apply to all qubits in the operation's targets.
                targetQubits = [...(operation.targets ?? [])];
            }

            // Validate qubit indices.
            for (const q of targetQubits) {
                if (!Number.isInteger(q) || q < 0 || q >= this.qubits) {
                    throw new Error(`Noise model targets qubit ${q} which is out of range [0, ${this.qubits - 1}].`);
                }
            }

            // Apply the noise channel.
            const result = spec.noiseModel.apply(this.real, this.imaginary, this.qubits, targetQubits);
            this.real = result.real;
            this.imaginary = result.imag;
        }
    }

    async run(source, shots = 1024, languageId) {
        throw new Error("DensityMatrixSimulator.run() is not supported. Use runIR() with pre-compiled QuantumIR.");
    }

    async measure(qubit) {
        return this.measureNow(qubit);
    }

    async stop() {
        this.cancelled = true;
    }

    /**
     * Compute purity Tr(ρ²) as a measure of mixedness.
     * Purity = 1 for pure states, < 1 for mixed states.
     *
     * @returns {number} Purity value in [1/dim, 1].
     */
    purity() {
        let purity = 0;
        const dim = this.dim;
        for (let i = 0; i < dim; i++) {
            for (let j = 0; j < dim; j++) {
                const r = this.real[i * dim + j];
                const im = this.imaginary[i * dim + j];
                purity += r * r + im * im;
            }
        }
        return purity;
    }

    /**
     * Compute the trace of the density matrix (should be 1 for valid states).
     *
     * @returns {number} Trace value.
     */
    trace() {
        let trace = 0;
        const dim = this.dim;
        for (let i = 0; i < dim; i++) {
            trace += this.real[i * dim + i];
        }
        return trace;
    }

    /**
     * Check if the density matrix is Hermitian (ρ = ρ†) within tolerance.
     *
     * @param {number} tol - Tolerance for Hermiticity check.
     * @returns {boolean} True if Hermitian within tolerance.
     */
    isHermitian(tol = 1e-10) {
        const dim = this.dim;
        for (let i = 0; i < dim; i++) {
            for (let j = i + 1; j < dim; j++) {
                const rij = this.real[i * dim + j];
                const iij = this.imaginary[i * dim + j];
                const rji = this.real[j * dim + i];
                const iji = this.imaginary[j * dim + i];
                if (Math.abs(rij - rji) > tol || Math.abs(iij + iji) > tol) {
                    return false;
                }
            }
        }
        return true;
    }
}

exports.DensityMatrixSimulator = DensityMatrixSimulator;
exports.MAX_DENSITY_MATRIX_QUBITS = MAX_DENSITY_MATRIX_QUBITS;
exports.DEFAULT_DENSITY_MATRIX_MEMORY_BUDGET_MB = DEFAULT_DENSITY_MATRIX_MEMORY_BUDGET_MB;
exports.SUPPORTED_DENSITY_MATRIX_OPCODES = SUPPORTED_DENSITY_MATRIX_OPCODES;
