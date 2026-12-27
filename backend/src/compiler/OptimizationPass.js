"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.OptimizationPass = exports.OptimizationLevel = void 0;

/**
 * Optimization levels. Higher levels include all passes from lower levels.
 *
 * NONE: Execute zero optimisation passes. Existing compilation behaviour is
 *       preserved exactly.
 * BASIC: Reserved for fundamental optimisations (gate cancellation, identity
 *        removal, rotation simplification).
 * STANDARD: Reserved for combined optimisation passes (gate fusion,
 *           commutation analysis).
 * AGGRESSIVE: Reserved for advanced optimisations (gate decomposition,
 *             Clifford simplification, Toffoli decomposition, depth reduction).
 */
const OptimizationLevel = {
    NONE: 0,
    BASIC: 1,
    STANDARD: 2,
    AGGRESSIVE: 3,
};
exports.OptimizationLevel = OptimizationLevel;

const LEVEL_NAMES = {
    [OptimizationLevel.NONE]: "NONE",
    [OptimizationLevel.BASIC]: "BASIC",
    [OptimizationLevel.STANDARD]: "STANDARD",
    [OptimizationLevel.AGGRESSIVE]: "AGGRESSIVE",
};
exports.LEVEL_NAMES = LEVEL_NAMES;

/**
 * Result of a single pass execution.
 */
class PassResult {
    constructor() {
        this.passId = "";
        this.passName = "";
        this.executed = false;
        this.enabled = false;
        this.skipped = false;
        this.skipReason = null;
        this.transformations = 0;
        this.timeMs = 0;
        this.error = null;
        this.metricsBefore = null;
        this.metricsAfter = null;
    }
}
exports.PassResult = PassResult;

/**
 * Structured result of a full optimisation run.
 */
class OptimizationResult {
    constructor(ir, level) {
        this.optimizedIR = ir;
        this.level = level;
        this.levelName = LEVEL_NAMES[level] || "UNKNOWN";
        this.valid = true;
        this.passes = [];
        this.totalTimeMs = 0;
        this.metricsBefore = null;
        this.metricsAfter = null;
        this.error = null;
    }
    addPassResult(result) {
        this.passes.push(result);
        this.totalTimeMs += result.timeMs;
        if (result.error) {
            this.valid = false;
            this.error = result.error;
        }
    }
    get executedPassCount() {
        return this.passes.filter((p) => p.executed).length;
    }
    get skippedPassCount() {
        return this.passes.filter((p) => p.skipped).length;
    }
    get totalTransformations() {
        return this.passes.reduce((sum, p) => sum + p.transformations, 0);
    }
}
exports.OptimizationResult = OptimizationResult;

/**
 * Abstract base class for all compiler optimisation passes.
 *
 * Concrete passes extend this class and implement `run(ir, context)`.
 * The base class provides pass identity, metadata, enabled/disabled state,
 * dependency declarations, and transformation statistics.
 */
class OptimizationPass {
    /**
     * @param {Object} options
     * @param {string} options.id - Unique pass identifier.
     * @param {string} options.name - Human-readable pass name.
     * @param {string} options.description - Description of what the pass does.
     * @param {number} [options.level=OptimizationLevel.BASIC] - Minimum
     *   optimization level at which this pass is eligible to run.
     * @param {string[]} [options.dependencies=[]] - Pass IDs that must run
     *   before this pass.
     * @param {boolean} [options.enabled=true] - Whether the pass is enabled.
     */
    constructor(options = {}) {
        if (!options.id || typeof options.id !== "string") {
            throw new Error("OptimizationPass requires a non-empty string 'id'.");
        }
        if (!options.name || typeof options.name !== "string") {
            throw new Error("OptimizationPass requires a non-empty string 'name'.");
        }
        this.id = options.id;
        this.name = options.name;
        this.description = options.description || "";
        this.level = options.level !== undefined ? options.level : OptimizationLevel.BASIC;
        this.dependencies = Array.isArray(options.dependencies) ? [...options.dependencies] : [];
        this.enabled = options.enabled !== false;
        this._transformations = 0;
        this._lastRunTimeMs = 0;
        this._lastRunError = null;
    }

    /**
     * Get the optimization level at which this pass is eligible to run.
     * @returns {number}
     */
    getLevel() {
        return this.level;
    }

    /**
     * Whether this pass is eligible to run at the given optimization level.
     * @param {number} level
     * @returns {boolean}
     */
    isEligibleAt(level) {
        return this.enabled && level >= this.level;
    }

    /**
     * Get transformation statistics from the last run.
     * @returns {number}
     */
    getStats() {
        return this._transformations;
    }

    /**
     * Get the execution time of the last run in milliseconds.
     * @returns {number}
     */
    getLastRunTimeMs() {
        return this._lastRunTimeMs;
    }

    /**
     * Get the error from the last run, if any.
     * @returns {Error|null}
     */
    getLastRunError() {
        return this._lastRunError;
    }

    /**
     * Validate the IR before running. Returns an array of diagnostic messages.
     * An empty array means the IR is structurally valid for this pass.
     * @param {Object} ir
     * @returns {string[]}
     */
    validate(ir) {
        const diagnostics = [];
        if (!ir) {
            diagnostics.push(`Pass '${this.id}': IR is null or undefined.`);
            return diagnostics;
        }
        if (!Array.isArray(ir.operations)) {
            diagnostics.push(`Pass '${this.id}': IR.operations must be an array.`);
        }
        return diagnostics;
    }

    /**
     * Execute the pass on the given IR.
     * @param {Object} ir - QuantumIR to optimise.
     * @param {Object} [context] - Optional execution context.
     * @returns {Object} The (possibly modified) IR.
     * @throws {Error} If called on the base class without being overridden.
     */
    run(ir, context) {
        throw new Error(
            `OptimizationPass '${this.id}' does not implement the 'run(ir, context)' method.`
        );
    }

    /**
     * Internal wrapper that tracks execution time, errors, and stats.
     * @param {Object} ir
     * @param {Object} [context]
     * @returns {Object}
     */
    _executeWithTracking(ir, context) {
        const start = process.hrtime.bigint();
        this._lastRunError = null;
        try {
            const result = this.run(ir, context);
            const end = process.hrtime.bigint();
            this._lastRunTimeMs = Number(end - start) / 1_000_000;
            return result;
        }
        catch (error) {
            const end = process.hrtime.bigint();
            this._lastRunTimeMs = Number(end - start) / 1_000_000;
            this._lastRunError = error instanceof Error ? error : new Error(String(error));
            throw this._lastRunError;
        }
    }
}
exports.OptimizationPass = OptimizationPass;
