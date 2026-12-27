"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.SparseStateVectorSimulator = void 0;

const SilqCompiler_1 = require("./backend/src/compiler/SilqCompiler");
const languages_1 = require("./backend/src/languages");
const StateVectorSimulator_1 = require("./StateVectorSimulator");

const SUPPORTED_STATE_VECTOR_OPCODES = StateVectorSimulator_1.SUPPORTED_STATE_VECTOR_OPCODES;

const DEFAULT_MEMORY_BUDGET_MB = 1024;
const BYTES_PER_AMPLITUDE = 16;
const MAP_ENTRY_OVERHEAD_BYTES = 64;
const NORMALIZATION_TOLERANCE = 1e-10;

class SparseStateVectorSimulator {
    constructor(compiler, registry, options) {
        if (options === undefined && compiler !== undefined && typeof compiler === 'object' && compiler !== null && !Array.isArray(compiler)) {
            options = compiler;
            compiler = undefined;
            registry = undefined;
        }
        this.compiler = compiler || new SilqCompiler_1.SilqCompiler();
        this.registry = registry || languages_1.defaultLanguageRegistry;
        this.n = 0;
        this.sparseMap = null;
        this.denseSimulator = null;
        this.fellBackToDense = false;
        this.discardedProbability = 0;
        this.maxQubits = options?.maxQubits ?? 28;
        this.maxOperations = options?.maxOperations ?? 10000;
        this.maxShots = options?.maxShots ?? 100000;
        this.memoryBudgetMB = options?.memoryBudgetMB ?? DEFAULT_MEMORY_BUDGET_MB;
        this.maxResultAmplitudes = options?.maxResultAmplitudes ?? (1 << 20);
        this.sparsityThreshold = options?.sparsityThreshold ?? 0.25;
        this.maxSparseSize = options?.maxSparseSize ?? (1 << 20);
        this.pruningThreshold = options?.pruningThreshold ?? null;
        this.cancelled = false;
        this.rng = Math.random;
        this.samplingRng = Math.random;
        if (options?.rng) {
            this.rng = options.rng;
            this.samplingRng = options.rng;
        } else if (options?.seed != null) {
            this.rng = SparseStateVectorSimulator.createMulberry32(options.seed);
            this.samplingRng = SparseStateVectorSimulator.createMulberry32(options.seed ^ 0x9E3779B9);
        } else {
            this.rng = Math.random;
            this.samplingRng = Math.random;
        }
    }

    _renormalizeByProbability(prob) {
        if (prob > 0) {
            const scale = 1 / Math.sqrt(prob);
            for (const [, amp] of this.sparseMap) {
                amp.re *= scale;
                amp.im *= scale;
            }
        }
    }

    _pruneAndRenormalize() {
        if (this.pruningThreshold == null || this.pruningThreshold <= 0) return;
        const cutoffSq = this.pruningThreshold * this.pruningThreshold;
        for (const [i, amp] of this.sparseMap) {
            const p = amp.re * amp.re + amp.im * amp.im;
            if (p < cutoffSq) {
                this.discardedProbability += p;
                this.sparseMap.delete(i);
            }
        }
        // Renormalize surviving state
        let sum = 0;
        for (const [, amp] of this.sparseMap) {
            sum += amp.re * amp.re + amp.im * amp.im;
        }
        if (sum > 0 && Math.abs(sum - 1) > 1e-10) {
            const scale = 1 / Math.sqrt(sum);
            for (const [, amp] of this.sparseMap) {
                amp.re *= scale;
                amp.im *= scale;
            }
        }
    }

    _checkFallback() {
        if (this.denseSimulator || this.n === 0) return;
        const totalSize = 1 << this.n;
        if (this.sparseMap.size > this.maxSparseSize ||
            (this.sparseMap.size / totalSize) > this.sparsityThreshold) {
            this._convertToDense();
        }
    }

    _commitUpdates(updates) {
        for (const [idx, val] of updates) {
            if (val.re === 0 && val.im === 0) {
                this.sparseMap.delete(idx);
            } else {
                this.sparseMap.set(idx, val);
            }
        }
        this._pruneAndRenormalize();
        this._checkFallback();
    }

    setSeed(seed) {
        if (seed === null) {
            this.rng = Math.random;
            this.samplingRng = Math.random;
        } else {
            this.rng = SparseStateVectorSimulator.createMulberry32(seed);
            this.samplingRng = SparseStateVectorSimulator.createMulberry32(seed ^ 0x9E3779B9);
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

    assertQubit(qubit) {
        if (!Number.isInteger(qubit) || qubit < 0 || qubit >= this.n) {
            throw new Error(`Invalid qubit index ${qubit}.`);
        }
    }

    supportsGate(opcode) {
        return SUPPORTED_STATE_VECTOR_OPCODES.includes(opcode);
    }

    getLimits() {
        return {
            maxQubits: this.maxQubits,
            maxOperations: this.maxOperations,
            maxShots: this.maxShots,
            engineType: "sparse-state-vector",
            memoryBudgetMB: this.memoryBudgetMB,
        };
    }

    estimateMemoryMB(qubits) {
        if (!Number.isInteger(qubits) || qubits < 1) {
            throw new Error("Qubit count must be a positive integer.");
        }
        if (qubits > 30) {
            throw new Error(`Qubit count ${qubits} would cause integer overflow in state-vector sizing.`);
        }
        const denseBytes = (1 << qubits) * BYTES_PER_AMPLITUDE;
        const theoreticalMapEntryBytes = MAP_ENTRY_OVERHEAD_BYTES;
        return {
            qubits,
            size: 1 << qubits,
            denseBytes,
            denseMB: denseBytes / (1024 * 1024),
            theoreticalMapEntryBytes,
            theoreticalMapEntryMB: theoreticalMapEntryBytes / (1024 * 1024),
            checkpointBytes: denseBytes,
            checkpointMB: denseBytes / (1024 * 1024),
            peakBytes: denseBytes * 2,
            peakMB: (denseBytes * 2) / (1024 * 1024),
            note: "Map entry overhead is runtime-dependent; these are theoretical estimates.",
        };
    }

    initialize(qubits) {
        if (!Number.isInteger(qubits) || qubits < 1 || qubits > this.maxQubits) {
            throw new Error(`Sparse simulation supports 1–${this.maxQubits} qubits.`);
        }
        const memoryEstimate = this.estimateMemoryMB(qubits);
        if (memoryEstimate.peakMB > this.memoryBudgetMB) {
            throw new Error(
                `Sparse simulation requires approximately ${memoryEstimate.peakMB.toFixed(1)} MB ` +
                `of peak memory which exceeds the memory budget of ${this.memoryBudgetMB} MB. ` +
                `Reduce qubit count or increase memoryBudgetMB.`
            );
        }
        this.n = qubits;
        this.sparseMap = new Map();
        this.sparseMap.set(0, { re: 1, im: 0 });
        this.fellBackToDense = false;
        this.denseSimulator = null;
    }

    applySingle(target, m00, m01, m10, m11) {
        const bit = 1 << target;
        const updates = new Map();
        const seen = new Set();
        for (const [i, amp] of this.sparseMap) {
            if (seen.has(i)) continue;
            const j = i ^ bit;
            seen.add(i);
            seen.add(j);
            const ampJ = this.sparseMap.get(j);
            const r0 = amp.re, im0 = amp.im;
            const r1 = ampJ ? ampJ.re : 0;
            const im1 = ampJ ? ampJ.im : 0;
            const newRi = m00[0] * r0 - m00[1] * im0 + m01[0] * r1 - m01[1] * im1;
            const newIm = m00[0] * im0 + m00[1] * r0 + m01[0] * im1 + m01[1] * r1;
            const newRj = m10[0] * r0 - m10[1] * im0 + m11[0] * r1 - m11[1] * im1;
            const newImj = m10[0] * im0 + m10[1] * r0 + m11[0] * im1 + m11[1] * r1;
            updates.set(i, { re: newRi, im: newIm });
            updates.set(j, { re: newRj, im: newImj });
        }
        this._commitUpdates(updates);
    }

    applyH(q) {
        const bit = 1 << q;
        const s = 1 / Math.sqrt(2);
        const updates = new Map();
        const seen = new Set();
        for (const [i, amp] of this.sparseMap) {
            if (seen.has(i)) continue;
            const j = i ^ bit;
            seen.add(i);
            seen.add(j);
            const ampJ = this.sparseMap.get(j);
            const r0 = amp.re, im0 = amp.im;
            const r1 = ampJ ? ampJ.re : 0;
            const im1 = ampJ ? ampJ.im : 0;
            const newRj = s * (r0 - r1);
            const newImj = s * (im0 - im1);
            const newRi = s * (r0 + r1);
            const newIm = s * (im0 + im1);
            updates.set(i, { re: newRi, im: newIm });
            updates.set(j, { re: newRj, im: newImj });
        }
        this._commitUpdates(updates);
    }

    applyX(q) {
        const bit = 1 << q;
        const updates = new Map();
        const seen = new Set();
        for (const [i, amp] of this.sparseMap) {
            if (seen.has(i)) continue;
            const j = i ^ bit;
            seen.add(i);
            seen.add(j);
            const ampJ = this.sparseMap.get(j) || { re: 0, im: 0 };
            updates.set(i, ampJ);
            updates.set(j, amp);
        }
        this._commitUpdates(updates);
    }

    applyY(q) {
        const bit = 1 << q;
        const updates = new Map();
        const seen = new Set();
        for (const [i, amp] of this.sparseMap) {
            if (seen.has(i)) continue;
            const j = i ^ bit;
            seen.add(i);
            seen.add(j);
            const ampJ = this.sparseMap.get(j);
            const r0 = amp.re, im0 = amp.im;
            const r1 = ampJ ? ampJ.re : 0;
            const im1 = ampJ ? ampJ.im : 0;
            updates.set(i, { re: im1, im: -r1 });
            updates.set(j, { re: -im0, im: r0 });
        }
        this._commitUpdates(updates);
    }

    applyZ(q) {
        const bit = 1 << q;
        for (const [i, amp] of this.sparseMap) {
            if (i & bit) {
                amp.re = -amp.re;
                amp.im = -amp.im;
            }
        }
    }

    applyS(q, isSdg) {
        const bit = 1 << q;
        for (const [i, amp] of this.sparseMap) {
            if (i & bit) {
                const r = amp.re, im = amp.im;
                if (isSdg) {
                    amp.re = im;
                    amp.im = -r;
                } else {
                    amp.re = -im;
                    amp.im = r;
                }
            }
        }
    }

    applyT(q, isSdg) {
        const bit = 1 << q;
        const phase = isSdg ? -Math.PI / 4 : Math.PI / 4;
        const c = Math.cos(phase);
        const s = Math.sin(phase);
        for (const [i, amp] of this.sparseMap) {
            if (i & bit) {
                const r = amp.re, im = amp.im;
                amp.re = c * r - s * im;
                amp.im = s * r + c * im;
            }
        }
    }

    applyCNOT(c, t) {
        const bitC = 1 << c;
        const bitT = 1 << t;
        const updates = new Map();
        const seen = new Set();
        for (const [i, amp] of this.sparseMap) {
            if (seen.has(i)) continue;
            if (!(i & bitC)) continue;
            const j = i ^ bitT;
            seen.add(i);
            seen.add(j);
            const ampJ = this.sparseMap.get(j);
            updates.set(i, ampJ || { re: 0, im: 0 });
            updates.set(j, amp);
        }
        this._commitUpdates(updates);
    }

    applyCZ(c, t) {
        const bitC = 1 << c;
        const bitT = 1 << t;
        for (const [i, amp] of this.sparseMap) {
            if ((i & bitC) && (i & bitT)) {
                amp.re = -amp.re;
                amp.im = -amp.im;
            }
        }
    }

    applySWAP(a, b) {
        const bitA = 1 << a;
        const bitB = 1 << b;
        const updates = new Map();
        const seen = new Set();
        for (const [i, amp] of this.sparseMap) {
            if (seen.has(i)) continue;
            if ((i & bitA) === (i & bitB)) continue;
            const j = i ^ bitA ^ bitB;
            seen.add(i);
            seen.add(j);
            const ampJ = this.sparseMap.get(j);
            updates.set(i, ampJ || { re: 0, im: 0 });
            updates.set(j, amp);
        }
        this._commitUpdates(updates);
    }

    applyCCX(c0, c1, t) {
        const bitC0 = 1 << c0;
        const bitC1 = 1 << c1;
        const bitT = 1 << t;
        const updates = new Map();
        const seen = new Set();
        for (const [i, amp] of this.sparseMap) {
            if (seen.has(i)) continue;
            if (!(i & bitC0) || !(i & bitC1)) continue;
            const j = i ^ bitT;
            seen.add(i);
            seen.add(j);
            const ampJ = this.sparseMap.get(j);
            updates.set(i, ampJ || { re: 0, im: 0 });
            updates.set(j, amp);
        }
        this._commitUpdates(updates);
    }

    measureNow(qubit) {
        if (this.fellBackToDense && this.denseSimulator) {
            return this.denseSimulator.measureNow(qubit);
        }
        this.assertQubit(qubit);
        const bit = 1 << qubit;
        let p0 = 0;
        let p1 = 0;
        for (const [i, amp] of this.sparseMap) {
            const p = amp.re * amp.re + amp.im * amp.im;
            if (i & bit) p1 += p; else p0 += p;
        }
        const outcome = this.rng() < p0 ? 0 : 1;
        this._collapse(qubit, outcome);
        return outcome;
    }

    async measure(qubit) {
        return this.measureNow(qubit);
    }

    _collapse(qubit, result) {
        const bit = 1 << qubit;
        let totalProb = 0;
        for (const [i, amp] of this.sparseMap) {
            if ((i & bit) !== (result ? bit : 0)) {
                this.sparseMap.delete(i);
            } else {
                totalProb += amp.re * amp.re + amp.im * amp.im;
            }
        }
        if (totalProb > 0) {
            const scale = 1 / Math.sqrt(totalProb);
            for (const [i, amp] of this.sparseMap) {
                amp.re *= scale;
                amp.im *= scale;
            }
        }
    }

    applyReset(q) {
        this.assertQubit(q);
        const bit = 1 << q;
        let p0 = 0;
        let p1 = 0;
        for (const [i, amp] of this.sparseMap) {
            const p = amp.re * amp.re + amp.im * amp.im;
            if (i & bit) p1 += p; else p0 += p;
        }
        const outcome = this.rng() < p0 ? 0 : 1;

        if (outcome === 0) {
            const kept = new Map();
            for (const [i, amp] of this.sparseMap) {
                if (!(i & bit)) {
                    kept.set(i, amp);
                }
            }
            this.sparseMap = kept;
            this._renormalizeByProbability(p0);
        } else {
            const moved = new Map();
            for (const [i, amp] of this.sparseMap) {
                if (i & bit) {
                    moved.set(i ^ bit, amp);
                }
            }
            this.sparseMap = moved;
            this._renormalizeByProbability(p1);
        }
    }

    _convertToDense() {
        if (this.denseSimulator) return;
        const n = this.n;
        const denseBytes = (1 << n) * BYTES_PER_AMPLITUDE;
        const checkpointBytes = denseBytes;
        const tempBytes = denseBytes;
        const totalBytes = denseBytes + checkpointBytes + tempBytes;
        const totalMB = totalBytes / (1024 * 1024);
        if (totalMB > this.memoryBudgetMB) {
            throw new Error(
                `Sparse-to-dense fallback requires approximately ${totalMB.toFixed(1)} MB ` +
                `which exceeds the memory budget of ${this.memoryBudgetMB} MB.`
            );
        }
        const dense = new StateVectorSimulator_1.StateVectorSimulator(undefined, undefined, {
            maxQubits: this.maxQubits,
            maxOperations: this.maxOperations,
            maxShots: this.maxShots,
            memoryBudgetMB: this.memoryBudgetMB,
            maxResultAmplitudes: this.maxResultAmplitudes,
            rng: this.rng,
            seed: this.rng.getState ? this.rng.getState() : undefined,
        });
        dense.n = n;
        dense.initialize(n);
        for (const [i, amp] of this.sparseMap) {
            dense.real[i] = amp.re;
            dense.imaginary[i] = amp.im;
        }
        this.denseSimulator = dense;
        this.fellBackToDense = true;
        this.sparseMap = null;
    }

    async runIR(ir, shots = 1024) {
        if (!Number.isInteger(ir.qubits) || ir.qubits < 1 || ir.qubits > this.maxQubits) {
            throw new Error(`Sparse simulation supports 1–${this.maxQubits} qubits.`);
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

        const hasMeasurement = ir.operations.some((op) => op.opcode === "measure" || op.opcode === "reset");

        let counts;
        let probabilities;
        let probabilitiesAreEmpirical;

        if (hasMeasurement && shots > 1) {
            counts = {};
            for (let shot = 0; shot < shots; shot++) {
                if (this.cancelled) throw new Error("Simulation stopped.");
                this.initialize(ir.qubits);
                for (const operation of ir.operations) {
                    if (this.cancelled) throw new Error("Simulation stopped.");
                    this.apply(operation);
                }
                const basis = this._sampleBasisState();
                counts[basis] = (counts[basis] ?? 0) + 1;
            }
            probabilitiesAreEmpirical = true;
            const total = Object.values(counts).reduce((a, b) => a + b, 0);
            probabilities = {};
            for (const [state, count] of Object.entries(counts)) {
                probabilities[state] = count / total;
            }
        } else {
            this.initialize(ir.qubits);
            for (const operation of ir.operations) {
                if (this.cancelled) throw new Error("Simulation stopped.");
                this.apply(operation);
            }
            probabilities = this.probabilities();
            counts = this.sample(probabilities, shots);
            probabilitiesAreEmpirical = false;
        }

        const nonZeroCount = this.fellBackToDense
            ? this.denseSimulator.real.length
            : this.sparseMap.size;
        const isTrajectory = hasMeasurement && shots > 1;
        const includeFullState = !isTrajectory && nonZeroCount <= this.maxResultAmplitudes;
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
            sparseInfo: {
                nonZeroCount,
                totalSize: 1 << this.n,
                density: nonZeroCount / (1 << this.n),
                fellBackToDense: this.fellBackToDense,
                engine: this.fellBackToDense ? "dense" : "sparse",
                pruningThreshold: this.pruningThreshold,
                discardedProbability: this.pruningThreshold != null && this.pruningThreshold > 0 ? this.discardedProbability : null,
            },
            elapsedMs: Math.round(performance.now() - started),
        };
    }

    _sampleBasisState() {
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

    apply(operation) {
        if (this.fellBackToDense && this.denseSimulator) {
            this.denseSimulator.apply(operation);
            return;
        }
        const opcode = operation.opcode;
        if (!SUPPORTED_STATE_VECTOR_OPCODES.includes(opcode)) {
            throw new Error(`Sparse engine does not support gate '${opcode}'`);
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
            case "t":
                this.assertQubit(a);
                this.applyT(a);
                break;
            case "tdg":
                this.assertQubit(a);
                this.applyT(a, true);
                break;
            case "rx": {
                const theta = (operation.params ?? [0])[0];
                const c2 = Math.cos(theta / 2);
                const s2 = Math.sin(theta / 2);
                this.assertQubit(a);
                this.applySingle(a, [c2, 0], [0, -s2], [0, -s2], [c2, 0]);
                break;
            }
            case "ry": {
                const theta = (operation.params ?? [0])[0];
                const c2 = Math.cos(theta / 2);
                const s2 = Math.sin(theta / 2);
                this.assertQubit(a);
                this.applySingle(a, [c2, 0], [-s2, 0], [s2, 0], [c2, 0]);
                break;
            }
            case "rz": {
                const theta = (operation.params ?? [0])[0];
                const ch = Math.cos(theta / 2);
                const sh = Math.sin(theta / 2);
                this.assertQubit(a);
                this.applySingle(a, [ch, -sh], [0, 0], [0, 0], [ch, sh]);
                break;
            }
            case "u1": {
                const lambda = (operation.params ?? [0])[0];
                this.assertQubit(a);
                this.applySingle(a, [1, 0], [0, 0], [0, 0], [Math.cos(lambda), Math.sin(lambda)]);
                break;
            }
            case "u3": {
                const theta = (operation.params ?? [0])[0];
                const phi = (operation.params ?? [0])[1];
                const lambda = (operation.params ?? [0])[2];
                const c2 = Math.cos(theta / 2);
                const s2 = Math.sin(theta / 2);
                const m00 = [c2, 0];
                const m01 = [-s2 * Math.cos(lambda), -s2 * Math.sin(lambda)];
                const m10 = [s2 * Math.cos(phi), s2 * Math.sin(phi)];
                const m11 = [c2 * Math.cos(phi + lambda), c2 * Math.sin(phi + lambda)];
                this.assertQubit(a);
                this.applySingle(a, m00, m01, m10, m11);
                break;
            }
            case "cx": {
                const control = (operation.controls && operation.controls[0] !== undefined)
                    ? operation.controls[0] : a;
                const target = (operation.targets && operation.targets[0] !== undefined)
                    ? operation.targets[0] : b;
                this.assertQubit(control);
                this.assertQubit(target);
                this.applyCNOT(control, target);
                break;
            }
            case "cz": {
                const control = (operation.controls && operation.controls[0] !== undefined)
                    ? operation.controls[0] : a;
                const target = (operation.targets && operation.targets[0] !== undefined)
                    ? operation.targets[0] : b;
                this.assertQubit(control);
                this.assertQubit(target);
                this.applyCZ(control, target);
                break;
            }
            case "ccx": {
                const c0 = (operation.controls && operation.controls[0] !== undefined)
                    ? operation.controls[0] : a;
                const c1 = (operation.controls && operation.controls[1] !== undefined)
                    ? operation.controls[1] : (operation.targets && operation.targets[1] !== undefined ? operation.targets[1] : b);
                const t = (operation.controls && operation.controls.length >= 2)
                    ? operation.targets[0]
                    : (operation.targets && operation.targets[2] !== undefined ? operation.targets[2] : (operation.targets && operation.targets.length > 2 ? operation.targets[2] : b));
                this.assertQubit(c0);
                this.assertQubit(c1);
                this.assertQubit(t);
                if (c0 === c1 || c0 === t || c1 === t) {
                    throw new Error("CCX requires three distinct qubit indices.");
                }
                this.applyCCX(c0, c1, t);
                break;
            }
            case "swap":
                this.assertQubit(a);
                this.assertQubit(b);
                if (a === b) {
                    throw new Error("SWAP targets must differ.");
                }
                this.applySWAP(a, b);
                break;
            case "measure":
                this.assertQubit(a);
                this.measureNow(a);
                break;
            case "reset":
                this.assertQubit(a);
                this.applyReset(a);
                break;
            default:
                throw new Error(`Sparse engine does not support gate '${opcode}'`);
        }
    }

    probabilities() {
        if (this.fellBackToDense && this.denseSimulator) {
            return this.denseSimulator.probabilities();
        }
        const probs = {};
        for (const [i, amp] of this.sparseMap) {
            const p = amp.re * amp.re + amp.im * amp.im;
            if (p > 1e-12) {
                probs[i.toString(2).padStart(this.n, "0")] = p;
            }
        }
        return probs;
    }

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

    stateVector() {
        if (this.fellBackToDense && this.denseSimulator) {
            return this.denseSimulator.stateVector();
        }
        const nonZeroCount = this.sparseMap.size;
        if (nonZeroCount > this.maxResultAmplitudes) {
            throw new Error(
                `State vector enumeration not supported for ${nonZeroCount} non-zero amplitudes ` +
                `(max ${this.maxResultAmplitudes}).`
            );
        }
        const output = [];
        for (const [i, amp] of this.sparseMap) {
            const basisStr = i.toString(2).padStart(this.n, "0");
            const magnitude = Math.hypot(amp.re, amp.im);
            if (magnitude > 1e-12) {
                output.push(`${magnitude.toFixed(3)}|${basisStr}⟩`);
            }
        }
        return output;
    }

    registers() {
        if (this.fellBackToDense && this.denseSimulator) {
            return this.denseSimulator.registers();
        }
        const result = [];
        for (let q = 0; q < this.n; q++) {
            const bit = 1 << q;
            let r00 = 0, r11 = 0, r01r = 0, r01i = 0;
            for (const [i, amp] of this.sparseMap) {
                const p = amp.re * amp.re + amp.im * amp.im;
                if (i & bit) {
                    r11 += p;
                } else {
                    r00 += p;
                    const j = i | bit;
                    const ampJ = this.sparseMap.get(j);
                    if (ampJ) {
                        r01r += amp.re * ampJ.re + amp.im * ampJ.im;
                        r01i += amp.im * ampJ.re - amp.re * ampJ.im;
                    }
                }
            }
            const x = 2 * r01r;
            const y = -2 * r01i;
            const z = r00 - r11;
            const EPS = 1e-14;
            const zero = Math.abs(r00) < EPS ? 0 : r00;
            const one = Math.abs(r11) < EPS ? 0 : r11;
            result.push({
                qubit: q,
                zero,
                one,
                bloch: {
                    x: Math.abs(x) < EPS ? 0 : x,
                    y: Math.abs(y) < EPS ? 0 : y,
                    z: Math.abs(z) < EPS ? 0 : z,
                },
            });
        }
        return result;
    }

    amplitudes() {
        if (this.fellBackToDense && this.denseSimulator) {
            return this.denseSimulator.amplitudes();
        }
        const nonZeroCount = this.sparseMap.size;
        if (nonZeroCount > this.maxResultAmplitudes) {
            throw new Error(
                `Amplitude enumeration not supported for ${nonZeroCount} non-zero amplitudes ` +
                `(max ${this.maxResultAmplitudes}).`
            );
        }
        const output = [];
        for (const [i, amp] of this.sparseMap) {
            const basisStr = i.toString(2).padStart(this.n, "0");
            const magnitude = Math.hypot(amp.re, amp.im);
            if (magnitude > 1e-12) {
                output.push({
                    basis: basisStr,
                    index: i,
                    real: amp.re,
                    imag: amp.im,
                    magnitude,
                    probability: magnitude * magnitude,
                    phase: Math.atan2(amp.im, amp.re),
                    phaseDegrees: (Math.atan2(amp.im, amp.re) * 180) / Math.PI,
                });
            }
        }
        return output;
    }

    captureExecutionState(shots = 1) {
        if (!Number.isInteger(shots) || shots < 0 || shots > this.maxShots) {
            throw new Error(`Invalid snapshot shot count: must be an integer between 0 and ${this.maxShots}.`);
        }
        const probs = this.probabilities();
        const nonZeroCount = this.fellBackToDense
            ? this.denseSimulator.real.length
            : this.sparseMap.size;
        const includeFullState = nonZeroCount <= this.maxResultAmplitudes;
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
        let checkpoint;
        if (this.fellBackToDense) {
            checkpoint = {
                qubits: this.n,
                n: this.n,
                real: Float64Array.from(this.denseSimulator.real),
                imaginary: Float64Array.from(this.denseSimulator.imaginary),
                dense: true,
                rngState: this.rng.getState ? this.rng.getState() : undefined,
                samplingRngState: this.samplingRng.getState ? this.samplingRng.getState() : undefined,
            };
        } else {
            const entries = [];
            for (const [i, amp] of this.sparseMap) {
                entries.push({ index: i, re: amp.re, im: amp.im });
            }
            checkpoint = {
                qubits: this.n,
                n: this.n,
                entries,
                dense: false,
                pruningThreshold: this.pruningThreshold,
                discardedProbability: this.discardedProbability,
                rngState: this.rng.getState ? this.rng.getState() : undefined,
                samplingRngState: this.samplingRng.getState ? this.samplingRng.getState() : undefined,
            };
        }
        return { checkpoint, result };
    }

    restoreExecutionState(checkpoint) {
        if (!checkpoint ||
            !Number.isInteger(checkpoint.qubits) ||
            checkpoint.qubits < 1 ||
            checkpoint.qubits > this.maxQubits) {
            throw new Error("Invalid sparse simulator checkpoint.");
        }
        this.n = checkpoint.qubits;
        this.fellBackToDense = checkpoint.dense === true;

        if (this.fellBackToDense) {
            if (!checkpoint.real || !checkpoint.imaginary ||
                checkpoint.real.length !== checkpoint.imaginary.length ||
                checkpoint.real.length !== (1 << this.n)) {
                throw new Error("Invalid sparse simulator checkpoint (dense).");
            }
            this.denseSimulator = new StateVectorSimulator_1.StateVectorSimulator(undefined, undefined, {
                maxQubits: this.maxQubits,
                maxOperations: this.maxOperations,
                maxShots: this.maxShots,
                memoryBudgetMB: this.memoryBudgetMB,
                maxResultAmplitudes: this.maxResultAmplitudes,
                rng: this.rng,
                seed: this.rng.getState ? this.rng.getState() : undefined,
            });
            this.denseSimulator.n = this.n;
            this.denseSimulator.qubits = this.n;
            this.denseSimulator.real = Float64Array.from(checkpoint.real);
            this.denseSimulator.imaginary = Float64Array.from(checkpoint.imaginary);
            this.sparseMap = null;
        } else {
            if (!checkpoint.entries || !Array.isArray(checkpoint.entries)) {
                throw new Error("Invalid sparse simulator checkpoint (sparse).");
            }
            this.sparseMap = new Map();
            for (const entry of checkpoint.entries) {
                if (!entry || typeof entry.index !== 'number' ||
                    typeof entry.re !== 'number' || typeof entry.im !== 'number') {
                    throw new Error("Invalid sparse simulator checkpoint entry.");
                }
                this.sparseMap.set(entry.index, { re: entry.re, im: entry.im });
            }
            this.denseSimulator = null;
            if (checkpoint.pruningThreshold !== undefined) {
                this.pruningThreshold = checkpoint.pruningThreshold;
            }
            if (checkpoint.discardedProbability !== undefined) {
                this.discardedProbability = checkpoint.discardedProbability;
            }
        }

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

exports.SparseStateVectorSimulator = SparseStateVectorSimulator;