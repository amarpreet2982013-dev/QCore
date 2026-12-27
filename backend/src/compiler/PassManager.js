"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.PassManager = exports.PassManagerError = void 0;
const OptimizationPass_1 = require("./OptimizationPass");
const CircuitMetrics_1 = require("./CircuitMetrics");
const { OptimizationResult, LEVEL_NAMES } = OptimizationPass_1;

/**
 * Error thrown by PassManager for registration, dependency, or execution failures.
 */
class PassManagerError extends Error {
    constructor(message) {
        super(message);
        this.name = "PassManagerError";
    }
}
exports.PassManagerError = PassManagerError;

/**
 * PassManager manages the registration, ordering, enabling/disabling, and
 * execution of compiler optimisation passes.
 *
 * Passes are executed in dependency order: a pass with dependencies runs only
 * after all its dependencies have executed (or been skipped). Passes declare a
 * minimum optimization level; at level NONE, no passes execute, preserving
 * existing behaviour exactly.
 */
class PassManager {
    /**
     * @param {Object} options
     * @param {OptimizationPass[]} [options.passes=[]] - Initial passes to register.
     * @param {number} [options.level=OptimizationPass.OptimizationLevel.NONE] - Default optimization level.
     * @param {Object} [options.validator] - Optional IRValidator instance.
     */
    constructor(options = {}) {
        this._passes = new Map();
        this._level = options.level !== undefined ? options.level : OptimizationPass_1.OptimizationLevel.NONE;
        this._validator = options.validator || null;
        this._autoValidate = options.autoValidate !== false;
    }

    /**
     * Get the current optimization level.
     * @returns {number}
     */
    getLevel() {
        return this._level;
    }

    /**
     * Set the optimization level.
     * @param {number} level
     */
    setLevel(level) {
        if (!Number.isInteger(level) ||
            level < OptimizationPass_1.OptimizationLevel.NONE ||
            level > OptimizationPass_1.OptimizationLevel.AGGRESSIVE) {
            throw new PassManagerError(
                `Invalid optimization level ${level}. Must be one of: NONE=0, BASIC=1, STANDARD=2, AGGRESSIVE=3.`
            );
        }
        this._level = level;
    }

    /**
     * Get the optimization level name.
     * @returns {string}
     */
    getLevelName() {
        const names = {
            [OptimizationPass_1.OptimizationLevel.NONE]: "NONE",
            [OptimizationPass_1.OptimizationLevel.BASIC]: "BASIC",
            [OptimizationPass_1.OptimizationLevel.STANDARD]: "STANDARD",
            [OptimizationPass_1.OptimizationLevel.AGGRESSIVE]: "AGGRESSIVE",
        };
        return names[this._level] || "UNKNOWN";
    }

    /**
     * Register an optimisation pass.
     * @param {OptimizationPass} pass
     * @throws {PassManagerError} If a pass with the same id is already registered,
     *   or if the argument is not an OptimizationPass instance.
     */
    register(pass) {
        if (!(pass instanceof OptimizationPass_1.OptimizationPass)) {
            throw new PassManagerError("Registered pass must be an instance of OptimizationPass.");
        }
        if (this._passes.has(pass.id)) {
            throw new PassManagerError(
                `Pass '${pass.id}' is already registered. Use unregister() first or replace via unregister+register.`
            );
        }
        this._passes.set(pass.id, pass);
    }

    /**
     * Unregister a pass by id.
     * @param {string} id
     * @returns {boolean} True if a pass was removed.
     */
    unregister(id) {
        return this._passes.delete(id);
    }

    /**
     * Get a registered pass by id.
     * @param {string} id
     * @returns {OptimizationPass|null}
     */
    get(id) {
        return this._passes.get(id) || null;
    }

    /**
     * List all registered pass IDs.
     * @returns {string[]}
     */
    list() {
        return [...this._passes.keys()];
    }

    /**
     * Get all registered passes.
     * @returns {OptimizationPass[]}
     */
    listPasses() {
        return [...this._passes.values()];
    }

    /**
     * Enable a pass by id.
     * @param {string} id
     * @throws {PassManagerError} If no pass with that id is registered.
     */
    enable(id) {
        const pass = this._passes.get(id);
        if (!pass) {
            throw new PassManagerError(`Pass '${id}' is not registered.`);
        }
        pass.enabled = true;
    }

    /**
     * Disable a pass by id.
     * @param {string} id
     * @throws {PassManagerError} If no pass with that id is registered.
     */
    disable(id) {
        const pass = this._passes.get(id);
        if (!pass) {
            throw new PassManagerError(`Pass '${id}' is not registered.`);
        }
        pass.enabled = false;
    }

    /**
     * Check whether a pass is enabled.
     * @param {string} id
     * @returns {boolean}
     */
    isEnabled(id) {
        const pass = this._passes.get(id);
        return pass ? pass.enabled : false;
    }

    /**
     * Validate that all registered dependencies are satisfiable (no missing
     * dependencies, no circular dependencies).
     * @returns {string[]} Array of error messages (empty if valid).
     */
    validateDependencies() {
        const errors = [];

        // Check for missing dependencies.
        for (const [id, pass] of this._passes) {
            for (const depId of pass.dependencies) {
                if (!this._passes.has(depId)) {
                    errors.push(`Pass '${id}' depends on unregistered pass '${depId}'.`);
                }
            }
        }

        // Check for circular dependencies using DFS.
        const WHITE = 0, GRAY = 1, BLACK = 2;
        const color = new Map();
        for (const id of this._passes.keys()) {
            color.set(id, WHITE);
        }

        const dfs = (id, stack) => {
            color.set(id, GRAY);
            stack.push(id);
            const pass = this._passes.get(id);
            for (const depId of pass.dependencies) {
                if (!this._passes.has(depId)) continue;
                const depColor = color.get(depId);
                if (depColor === GRAY) {
                    const cycleStart = stack.indexOf(depId);
                    const cycle = stack.slice(cycleStart).concat([depId]);
                    errors.push(`Circular dependency detected: ${cycle.join(" -> ")}.`);
                }
                else if (depColor === WHITE) {
                    dfs(depId, stack);
                }
            }
            stack.pop();
            color.set(id, BLACK);
        };

        for (const id of this._passes.keys()) {
            if (color.get(id) === WHITE) {
                dfs(id, []);
            }
        }

        return errors;
    }

    /**
     * Determine the execution order of all registered passes, respecting
     * dependencies. Includes passes at all levels and disabled passes, since
     * the caller may want to report on them as skipped.
     *
     * @returns {OptimizationPass[]} All passes in dependency order.
     */
    _resolveExecutionOrder() {
        const all = [...this._passes.values()];

        // Topological sort (Kahn's algorithm) on all registered passes.
        const inDegree = new Map();
        const dependents = new Map(); // depId -> [passIds that depend on it]

        for (const pass of all) {
            inDegree.set(pass.id, 0);
            dependents.set(pass.id, []);
        }

        for (const pass of all) {
            for (const depId of pass.dependencies) {
                if (this._passes.has(depId)) {
                    inDegree.set(pass.id, inDegree.get(pass.id) + 1);
                    dependents.get(depId).push(pass.id);
                }
            }
        }

        const queue = [];
        for (const [id, deg] of inDegree) {
            if (deg === 0) queue.push(id);
        }

        const ordered = [];
        while (queue.length > 0) {
            // Preserve registration order among equal-priority passes.
            const id = queue.shift();
            ordered.push(id);
            for (const dependentId of dependents.get(id)) {
                const newDeg = inDegree.get(dependentId) - 1;
                inDegree.set(dependentId, newDeg);
                if (newDeg === 0) {
                    queue.push(dependentId);
                }
            }
        }

        // Map back to pass instances.
        return ordered.map((id) => this._passes.get(id));
    }

    /**
     * Run all enabled passes eligible at the current level on the given IR.
     *
     * @param {Object} ir - QuantumIR to optimise.
     * @param {Object} [options]
     * @param {number} [options.level] - Override optimization level for this run.
     * @param {Object} [options.context] - Optional context passed to each pass.
     * @param {boolean} [options.validateIR=true] - Whether to run IRValidator before and after.
     * @returns {OptimizationResult}
     */
    run(ir, options = {}) {
        const level = options.level !== undefined ? options.level : this._level;
        const context = options.context || null;
        const validateIR = options.validateIR !== false;

        const result = new OptimizationResult(ir, level);

        // Validate dependencies before running.
        const depErrors = this.validateDependencies();
        if (depErrors.length > 0) {
            result.valid = false;
            result.error = new PassManagerError(depErrors.join("; "));
            return result;
        }

        // Optionally validate the input IR structurally.
        if (validateIR && this._validator) {
            const validation = this._validator.validate(ir);
            if (!validation.valid) {
                result.valid = false;
                result.error = new PassManagerError(
                    `Input IR is invalid: ${validation.errors.map((e) => e.message).join("; ")}`
                );
                return result;
            }
        }

        // Compute before-metrics.
        result.metricsBefore = (0, CircuitMetrics_1.computeMetrics)(ir);

        let currentIR = ir;
        const orderedPasses = this._resolveExecutionOrder();
        const failedPassIds = new Set();

        for (const pass of orderedPasses) {
            const passResult = new OptimizationPass_1.PassResult();
            passResult.passId = pass.id;
            passResult.passName = pass.name;
            passResult.enabled = pass.enabled;

            if (!pass.enabled) {
                passResult.skipped = true;
                passResult.skipReason = "disabled";
                result.addPassResult(passResult);
                continue;
            }

            // Passes above the current optimization level are skipped.
            if (!pass.isEligibleAt(level)) {
                passResult.skipped = true;
                passResult.skipReason = `below optimization level (pass requires ${LEVEL_NAMES[pass.getLevel()] || pass.getLevel()}, current is ${LEVEL_NAMES[level] || level})`;
                result.addPassResult(passResult);
                continue;
            }

            // A pass whose dependency failed or errored cannot safely execute.
            const failedDeps = pass.dependencies.filter((depId) => failedPassIds.has(depId));
            if (failedDeps.length > 0) {
                passResult.skipped = true;
                passResult.skipReason = `dependency failed: ${failedDeps.join(", ")}`;
                result.addPassResult(passResult);
                continue;
            }

            // Validate IR for this pass.
            const passValidation = pass.validate(currentIR);
            if (passValidation.length > 0) {
                passResult.skipped = true;
                passResult.skipReason = `validation: ${passValidation.join("; ")}`;
                result.addPassResult(passResult);
                continue;
            }

            const metricsBefore = (0, CircuitMetrics_1.computeMetrics)(currentIR);
            passResult.metricsBefore = metricsBefore;

            try {
                const start = process.hrtime.bigint();
                const nextIR = pass._executeWithTracking(currentIR, context);
                const end = process.hrtime.bigint();

                currentIR = nextIR;
                passResult.executed = true;
                passResult.transformations = pass.getStats();
                passResult.timeMs = Number(end - start) / 1_000_000;
                passResult.metricsAfter = (0, CircuitMetrics_1.computeMetrics)(currentIR);
            }
            catch (error) {
                passResult.executed = false;
                passResult.error = error instanceof Error ? error : new Error(String(error));
                passResult.timeMs = pass.getLastRunTimeMs();
                failedPassIds.add(pass.id);
                // Record the error but continue with remaining passes.
                // The overall result is marked invalid.
                result.valid = false;
            }

            result.addPassResult(passResult);
        }

        result.optimizedIR = currentIR;
        result.metricsAfter = (0, CircuitMetrics_1.computeMetrics)(currentIR);

        // Optionally validate the output IR structurally.
        if (validateIR && this._validator && result.valid) {
            const validation = this._validator.validate(currentIR);
            if (!validation.valid) {
                result.valid = false;
                result.error = new PassManagerError(
                    `Output IR is invalid after optimisation: ${validation.errors.map((e) => e.message).join("; ")}`
                );
            }
        }

        return result;
    }

    /**
     * Run passes and return only the optimized IR (convenience).
     * @param {Object} ir
     * @param {Object} [options]
     * @returns {Object} Optimized IR.
     */
    runIR(ir, options = {}) {
        const result = this.run(ir, options);
        if (!result.valid && result.error) {
            throw result.error;
        }
        return result.optimizedIR;
    }

    /**
     * Create a summary report of the last run.
     * @param {OptimizationResult} result
     * @returns {Object}
     */
    createReport(result) {
        return {
            level: result.levelName,
            valid: result.valid,
            totalTimeMs: result.totalTimeMs,
            totalTransformations: result.totalTransformations,
            executedPasses: result.executedPassCount,
            skippedPasses: result.skippedPassCount,
            totalPasses: result.passes.length,
            error: result.error ? result.error.message : null,
            metricsBefore: result.metricsBefore,
            metricsAfter: result.metricsAfter,
            metricsDiff: result.metricsBefore && result.metricsAfter
                ? result.metricsAfter.diff(result.metricsBefore)
                : null,
            passes: result.passes.map((p) => ({
                id: p.passId,
                name: p.passName,
                executed: p.executed,
                enabled: p.enabled,
                skipped: p.skipped,
                skipReason: p.skipReason,
                transformations: p.transformations,
                timeMs: p.timeMs,
                error: p.error ? p.error.message : null,
            })),
        };
    }
}
exports.PassManager = PassManager;
