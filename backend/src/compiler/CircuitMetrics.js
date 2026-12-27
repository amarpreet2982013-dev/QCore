"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.CircuitMetrics = exports.computeDepth = exports.computeMetrics = void 0;

/**
 * Single-qubit gate opcodes (act on exactly one target qubit, no controls).
 */
const SINGLE_QUBIT_OPCODES = new Set([
    "h", "x", "y", "z", "s", "sdg", "t", "tdg",
    "rx", "ry", "rz", "u1", "u3",
]);

/**
 * Multi-qubit gate opcodes (act on two or more qubits including controls).
 */
const MULTI_QUBIT_OPCODES = new Set(["cx", "cz", "ccx", "swap"]);

/**
 * Measurement opcodes.
 */
const MEASURE_OPCODES = new Set(["measure"]);

/**
 * Reset opcodes.
 */
const RESET_OPCODES = new Set(["reset"]);

/**
 * CircuitMetrics captures structural properties of a QuantumIR circuit.
 *
 * Depth is computed using a dependency-aware definition: each operation's
 * start time is the maximum of the availability times of all qubits it
 * touches (targets plus controls). Two gates acting on disjoint qubits can
 * execute in parallel (same depth layer). Gates sharing any qubit are
 * sequential. This is NOT a simple operation count.
 */
class CircuitMetrics {
    constructor() {
        this.totalOperations = 0;
        this.gateCount = 0;
        this.singleQubitGateCount = 0;
        this.multiQubitGateCount = 0;
        this.measurementCount = 0;
        this.resetCount = 0;
        this.depth = 0;
        this.qubitCount = 0;
        this.classicalBitCount = 0;
    }

    /**
     * Create a shallow copy of these metrics.
     * @returns {CircuitMetrics}
     */
    clone() {
        const copy = new CircuitMetrics();
        copy.totalOperations = this.totalOperations;
        copy.gateCount = this.gateCount;
        copy.singleQubitGateCount = this.singleQubitGateCount;
        copy.multiQubitGateCount = this.multiQubitGateCount;
        copy.measurementCount = this.measurementCount;
        copy.resetCount = this.resetCount;
        copy.depth = this.depth;
        copy.qubitCount = this.qubitCount;
        copy.classicalBitCount = this.classicalBitCount;
        return copy;
    }

    /**
     * Compare against another metrics instance for reporting.
     * @param {CircuitMetrics} other
     * @returns {Object} Differences for each numeric field.
     */
    diff(other) {
        return {
            totalOperations: this.totalOperations - other.totalOperations,
            gateCount: this.gateCount - other.gateCount,
            singleQubitGateCount: this.singleQubitGateCount - other.singleQubitGateCount,
            multiQubitGateCount: this.multiQubitGateCount - other.multiQubitGateCount,
            measurementCount: this.measurementCount - other.measurementCount,
            resetCount: this.resetCount - other.resetCount,
            depth: this.depth - other.depth,
        };
    }
}
exports.CircuitMetrics = CircuitMetrics;

/**
 * Compute the dependency-aware circuit depth.
 *
 * Algorithm:
 *   - Track the earliest available time for each qubit.
 *   - For each operation in program order, its start time is the maximum
 *     availability time across all qubits it touches (targets + controls).
 *   - Its end time is start time + 1 (one time unit per operation).
 *   - Update all involved qubits' availability to the end time.
 *   - Depth is the maximum end time across all operations.
 *
 * This means gates on disjoint qubits can share a depth layer, while gates
 * sharing any qubit (including control-target relationships) are sequential.
 *
 * @param {Array} operations - Array of operation objects with targets and controls.
 * @param {number} numQubits - Total number of qubits in the circuit.
 * @returns {number} Circuit depth.
 */
function computeDepth(operations, numQubits) {
    if (!Array.isArray(operations) || operations.length === 0) {
        return 0;
    }
    const n = Number.isInteger(numQubits) && numQubits > 0 ? numQubits : 0;
    // Determine the highest qubit index referenced, to size the availability array.
    let maxQubitIndex = n - 1;
    for (const op of operations) {
        const targets = Array.isArray(op.targets) ? op.targets : [];
        const controls = Array.isArray(op.controls) ? op.controls : [];
        for (const q of [...targets, ...controls]) {
            if (Number.isInteger(q) && q > maxQubitIndex) {
                maxQubitIndex = q;
            }
        }
    }
    const qubitAvailable = new Array(maxQubitIndex + 1).fill(0);
    let maxDepth = 0;

    for (const op of operations) {
        const targets = Array.isArray(op.targets) ? op.targets : [];
        const controls = Array.isArray(op.controls) ? op.controls : [];
        const involved = [...targets, ...controls];

        let startTime = 0;
        for (const q of involved) {
            if (Number.isInteger(q) && q >= 0 && q < qubitAvailable.length) {
                if (qubitAvailable[q] > startTime) {
                    startTime = qubitAvailable[q];
                }
            }
        }

        const endTime = startTime + 1;
        for (const q of involved) {
            if (Number.isInteger(q) && q >= 0 && q < qubitAvailable.length) {
                qubitAvailable[q] = endTime;
            }
        }

        if (endTime > maxDepth) {
            maxDepth = endTime;
        }
    }

    return maxDepth;
}
exports.computeDepth = computeDepth;

/**
 * Compute full CircuitMetrics for a QuantumIR.
 *
 * @param {Object} ir - QuantumIR with { qubits, classicalBits?, operations[] }.
 * @returns {CircuitMetrics}
 */
function computeMetrics(ir) {
    const metrics = new CircuitMetrics();

    if (!ir) {
        return metrics;
    }

    metrics.qubitCount = Number.isInteger(ir.qubits) && ir.qubits > 0 ? ir.qubits : 0;
    metrics.classicalBitCount = Number.isInteger(ir.classicalBits) && ir.classicalBits > 0
        ? ir.classicalBits
        : 0;

    const operations = Array.isArray(ir.operations) ? ir.operations : [];
    metrics.totalOperations = operations.length;

    let gateCount = 0;
    let singleQubitGateCount = 0;
    let multiQubitGateCount = 0;
    let measurementCount = 0;
    let resetCount = 0;

    for (const op of operations) {
        const opcode = typeof op.opcode === "string" ? op.opcode : "";

        if (MEASURE_OPCODES.has(opcode)) {
            measurementCount++;
            continue;
        }
        if (RESET_OPCODES.has(opcode)) {
            resetCount++;
            continue;
        }

        // Everything else with a recognised opcode is treated as a gate.
        if (opcode.length > 0) {
            gateCount++;
            const targets = Array.isArray(op.targets) ? op.targets : [];
            const controls = Array.isArray(op.controls) ? op.controls : [];
            const qubitInvolvement = targets.length + controls.length;

            if (qubitInvolvement <= 1 || SINGLE_QUBIT_OPCODES.has(opcode)) {
                singleQubitGateCount++;
            }
            else if (MULTI_QUBIT_OPCODES.has(opcode) || qubitInvolvement >= 2) {
                multiQubitGateCount++;
            }
            else {
                // Fallback: single-qubit gate with no explicit controls/targets.
                singleQubitGateCount++;
            }
        }
    }

    metrics.gateCount = gateCount;
    metrics.singleQubitGateCount = singleQubitGateCount;
    metrics.multiQubitGateCount = multiQubitGateCount;
    metrics.measurementCount = measurementCount;
    metrics.resetCount = resetCount;

    // Depth is dependency-aware, not a simple operation count.
    metrics.depth = computeDepth(operations, metrics.qubitCount);

    return metrics;
}
exports.computeMetrics = computeMetrics;
