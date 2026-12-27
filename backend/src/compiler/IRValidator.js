"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.IRValidator = exports.ValidationResult = void 0;

/**
 * Opcodes that require parameters (rotation angles).
 */
const PARAM_REQUIRED_OPCODES = new Set(["rx", "ry", "rz", "u1", "u3"]);

/**
 * Number of parameters required per opcode.
 */
const PARAM_COUNTS = {
    rx: 1,
    ry: 1,
    rz: 1,
    u1: 1,
    u3: 3,
};

/**
 * All recognised simulator opcodes.
 */
const VALID_OPCODES = new Set([
    "h", "x", "y", "z", "s", "sdg", "t", "tdg",
    "rx", "ry", "rz", "u1", "u3",
    "cx", "cz", "ccx", "swap",
    "measure", "reset",
]);

/**
 * Result of a structural validation.
 */
class ValidationResult {
    constructor() {
        this.valid = true;
        this.errors = [];
        this.warnings = [];
    }

    addError(message, context) {
        this.valid = false;
        this.errors.push({ message, context: context || null });
    }

    addWarning(message, context) {
        this.warnings.push({ message, context: context || null });
    }

    toString() {
        const lines = [];
        if (!this.valid) {
            lines.push("IR validation failed:");
            for (const e of this.errors) {
                lines.push(`  - ${e.message}`);
            }
        }
        if (this.warnings.length > 0) {
            lines.push("IR validation warnings:");
            for (const w of this.warnings) {
                lines.push(`  * ${w.message}`);
            }
        }
        return lines.join("\n");
    }
}
exports.ValidationResult = ValidationResult;

/**
 * Structural validator for QuantumIR.
 *
 * This validator checks the structure and consistency of the IR without
 * performing expensive mathematical equivalence verification. It does not
 * silently rewrite invalid IR — it reports errors and lets the caller decide.
 */
class IRValidator {
    /**
     * @param {Object} options
     * @param {number} [options.maxQubits=28] - Maximum allowed qubit count.
     * @param {number} [options.maxClassicalBits=256] - Maximum allowed classical bits.
     * @param {number} [options.maxOperations=10000] - Maximum allowed operations.
     */
    constructor(options = {}) {
        this.maxQubits = options.maxQubits !== undefined ? options.maxQubits : 28;
        this.maxClassicalBits = options.maxClassicalBits !== undefined ? options.maxClassicalBits : 256;
        this.maxOperations = options.maxOperations !== undefined ? options.maxOperations : 10000;
    }

    /**
     * Validate a QuantumIR structurally.
     *
     * @param {Object} ir - QuantumIR with { qubits, classicalBits?, operations[] }.
     * @returns {ValidationResult}
     */
    validate(ir) {
        const result = new ValidationResult();

        if (!ir || typeof ir !== "object") {
            result.addError("IR is null, undefined, or not an object.");
            return result;
        }

        // Validate qubit count.
        if (!Number.isInteger(ir.qubits) || ir.qubits < 1) {
            result.addError(`IR.qubits must be a positive integer, got ${JSON.stringify(ir.qubits)}.`);
        }
        else if (ir.qubits > this.maxQubits) {
            result.addError(`IR.qubits (${ir.qubits}) exceeds maximum (${this.maxQubits}).`);
        }

        // Validate classical bit count.
        if (ir.classicalBits !== undefined) {
            if (!Number.isInteger(ir.classicalBits) || ir.classicalBits < 0) {
                result.addError(`IR.classicalBits must be a non-negative integer, got ${JSON.stringify(ir.classicalBits)}.`);
            }
            else if (ir.classicalBits > this.maxClassicalBits) {
                result.addError(`IR.classicalBits (${ir.classicalBits}) exceeds maximum (${this.maxClassicalBits}).`);
            }
        }

        // Validate operations array.
        if (!Array.isArray(ir.operations)) {
            result.addError("IR.operations must be an array.");
            return result;
        }

        if (ir.operations.length > this.maxOperations) {
            result.addError(`IR.operations length (${ir.operations.length}) exceeds maximum (${this.maxOperations}).`);
        }

        // Validate each operation.
        const seenTargets = new Map(); // qubit index -> operation index
        for (let i = 0; i < ir.operations.length; i++) {
            this._validateOperation(ir.operations[i], i, ir.qubits, ir.classicalBits, result);
        }

        return result;
    }

    /**
     * Validate a single operation.
     * @param {Object} op
     * @param {number} index
     * @param {number} numQubits
     * @param {number|undefined} numClassicalBits
     * @param {ValidationResult} result
     * @private
     */
    _validateOperation(op, index, numQubits, numClassicalBits, result) {
        const prefix = `Operation ${index}`;

        if (!op || typeof op !== "object") {
            result.addError(`${prefix} is null or not an object.`);
            return;
        }

        // Validate opcode.
        if (typeof op.opcode !== "string" || op.opcode.length === 0) {
            result.addError(`${prefix} has invalid opcode: ${JSON.stringify(op.opcode)}.`);
            return;
        }

        if (!VALID_OPCODES.has(op.opcode)) {
            result.addError(`${prefix} has unknown opcode '${op.opcode}'.`);
        }

        // Validate targets.
        if (!Array.isArray(op.targets)) {
            result.addError(`${prefix} (${op.opcode}) targets must be an array.`);
        }
        else {
            const targetSet = new Set();
            for (const t of op.targets) {
                if (!Number.isInteger(t) || t < 0) {
                    result.addError(`${prefix} (${op.opcode}) has invalid target qubit index: ${JSON.stringify(t)}.`);
                }
                else if (numQubits !== undefined && t >= numQubits) {
                    result.addError(`${prefix} (${op.opcode}) targets qubit ${t} which exceeds qubit count ${numQubits}.`);
                }
                else if (targetSet.has(t)) {
                    result.addError(`${prefix} (${op.opcode}) has duplicate target qubit ${t}.`);
                }
                else {
                    targetSet.add(t);
                }
            }
        }

        // Validate controls.
        if (op.controls !== undefined) {
            if (!Array.isArray(op.controls)) {
                result.addError(`${prefix} (${op.opcode}) controls must be an array.`);
            }
            else {
                const controlSet = new Set();
                for (const c of op.controls) {
                    if (!Number.isInteger(c) || c < 0) {
                        result.addError(`${prefix} (${op.opcode}) has invalid control qubit index: ${JSON.stringify(c)}.`);
                    }
                    else if (numQubits !== undefined && c >= numQubits) {
                        result.addError(`${prefix} (${op.opcode}) controls qubit ${c} which exceeds qubit count ${numQubits}.`);
                    }
                    else if (controlSet.has(c)) {
                        result.addError(`${prefix} (${op.opcode}) has duplicate control qubit ${c}.`);
                    }
                    else {
                        controlSet.add(c);
                    }
                }

                // A qubit cannot be both a control and a target in the same operation.
                if (Array.isArray(op.targets)) {
                    const targetSet = new Set(op.targets);
                    for (const c of op.controls) {
                        if (targetSet.has(c)) {
                            result.addError(`${prefix} (${op.opcode}) qubit ${c} is both a control and a target.`);
                        }
                    }
                }
            }
        }

        // Validate parameters for parameterised opcodes.
        if (PARAM_REQUIRED_OPCODES.has(op.opcode)) {
            const expected = PARAM_COUNTS[op.opcode] ?? 0;
            if (!Array.isArray(op.params) || op.params.length !== expected) {
                result.addError(
                    `${prefix} (${op.opcode}) requires ${expected} parameter(s), ` +
                    `got ${Array.isArray(op.params) ? op.params.length : "undefined"}.`
                );
            }
            else {
                for (let p = 0; p < op.params.length; p++) {
                    const param = op.params[p];
                    if (typeof param !== "number" || !Number.isFinite(param)) {
                        result.addError(
                            `${prefix} (${op.opcode}) parameter ${p} must be a finite number, got ${JSON.stringify(param)}.`
                        );
                    }
                }
            }
        }

        // Validate classical target.
        if (op.classicalTarget !== undefined) {
            if (!Number.isInteger(op.classicalTarget) || op.classicalTarget < 0) {
                result.addError(
                    `${prefix} (${op.opcode}) classicalTarget must be a non-negative integer, ` +
                    `got ${JSON.stringify(op.classicalTarget)}.`
                );
            }
            else if (numClassicalBits !== undefined && op.classicalTarget >= numClassicalBits) {
                result.addError(
                    `${prefix} (${op.opcode}) classicalTarget ${op.classicalTarget} exceeds classical bit count ${numClassicalBits}.`
                );
            }
        }

        // Validate condition.
        if (op.condition !== undefined) {
            if (op.condition === null || typeof op.condition !== "object" || Array.isArray(op.condition)) {
                result.addError(`${prefix} (${op.opcode}) condition must be a non-null object.`);
            }
            else {
                const { bits, equals } = op.condition;
                if (!Array.isArray(bits) || bits.length === 0) {
                    result.addError(`${prefix} (${op.opcode}) condition.bits must be a non-empty array.`);
                }
                else {
                    for (let b = 0; b < bits.length; b++) {
                        const bit = bits[b];
                        if (!Number.isInteger(bit) || bit < 0) {
                            result.addError(
                                `${prefix} (${op.opcode}) condition.bits[${b}] must be a non-negative integer, got ${JSON.stringify(bit)}.`
                            );
                        }
                        else if (numClassicalBits !== undefined && bit >= numClassicalBits) {
                            result.addError(
                                `${prefix} (${op.opcode}) condition.bits[${b}] (${bit}) exceeds classical bit count ${numClassicalBits}.`
                            );
                        }
                    }
                }
                if (typeof equals !== "string" || equals.length === 0) {
                    result.addError(`${prefix} (${op.opcode}) condition.equals must be a non-empty string.`);
                }
                else if (!/^[01]+$/.test(equals)) {
                    result.addError(
                        `${prefix} (${op.opcode}) condition.equals must be a binary string of 0s and 1s, got '${equals}'.`
                    );
                }
                else if (Array.isArray(bits) && equals.length !== bits.length) {
                    result.addError(
                        `${prefix} (${op.opcode}) condition.equals length (${equals.length}) ` +
                        `must match condition.bits length (${bits.length}).`
                    );
                }
            }
        }

        // Validate source location (optional but should be well-formed if present).
        if (op.source !== undefined && op.source !== null) {
            if (typeof op.source !== "object") {
                result.addError(`${prefix} (${op.opcode}) source must be an object if present.`);
            }
            else {
                const { start, end, line, column } = op.source;
                if (start !== undefined && typeof start !== "number") {
                    result.addError(`${prefix} (${op.opcode}) source.start must be a number.`);
                }
                if (end !== undefined && typeof end !== "number") {
                    result.addError(`${prefix} (${op.opcode}) source.end must be a number.`);
                }
                if (line !== undefined && !Number.isInteger(line)) {
                    result.addError(`${prefix} (${op.opcode}) source.line must be an integer.`);
                }
                if (column !== undefined && !Number.isInteger(column)) {
                    result.addError(`${prefix} (${op.opcode}) source.column must be an integer.`);
                }
            }
        }
    }

    /**
     * Convenience: throw if validation fails.
     * @param {Object} ir
     */
    assertValid(ir) {
        const result = this.validate(ir);
        if (!result.valid) {
            const messages = result.errors.map((e) => e.message).join("; ");
            throw new Error(`Invalid IR: ${messages}`);
        }
        return result;
    }
}
exports.IRValidator = IRValidator;
