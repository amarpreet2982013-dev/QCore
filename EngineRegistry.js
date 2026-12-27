"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.EngineRegistry = exports.EngineRegistrationError = exports.EngineNotFoundError = exports.defaultEngineRegistry = void 0;

/**
 * Error thrown when an engine registration fails (e.g., duplicate ID).
 */
class EngineRegistrationError extends Error {
    constructor(message) {
        super(message);
        this.name = "EngineRegistrationError";
    }
}
exports.EngineRegistrationError = EngineRegistrationError;

/**
 * Error thrown when an engine identifier is not found in the registry.
 */
class EngineNotFoundError extends Error {
    constructor(message) {
        super(message);
        this.name = "EngineNotFoundError";
    }
}
exports.EngineNotFoundError = EngineNotFoundError;

/**
 * Metadata describing a registered simulation engine.
 */
class EngineMetadata {
    constructor(id, name, category, capabilities, limits, version) {
        this.id = id;
        this.name = name;
        this.category = category;
        this.capabilities = capabilities;
        this.limits = limits;
        this.version = version;
    }
}
exports.EngineMetadata = EngineMetadata;

/**
 * Registry for simulation engines. Maps engine type strings to factory
 * functions that construct engine instances.
 *
 * The registry is additive: registering an engine makes it available for
 * creation via createEngine(id). Duplicate registrations are rejected unless
 * explicitly replaced via replaceEngine(id, ...).
 *
 * Existing code that directly constructs StateVectorSimulator (or any other
 * engine class) continues to work unchanged. The registry is an optional
 * layer for engine selection and discovery.
 */
class EngineRegistry {
    constructor() {
        this.engines = new Map();
    }

    /**
     * Register a simulation engine factory under a stable identifier.
     *
     * @param {string} id - Stable engine identifier (e.g., "state-vector").
     * @param {Function} factory - Constructor function that accepts an options
     *   object and returns an engine instance implementing the common engine
     *   interface.
     * @param {Object} metadata - Engine metadata:
     *   { name, category, capabilities: string[], limits: {...}, version }
     * @throws {EngineRegistrationError} If an engine with the same id is
     *   already registered.
     */
    registerEngine(id, factory, metadata = {}) {
        if (typeof id !== "string" || id.length === 0) {
            throw new EngineRegistrationError("Engine identifier must be a non-empty string.");
        }
        if (typeof factory !== "function") {
            throw new EngineRegistrationError(`Engine '${id}' factory must be a function.`);
        }
        if (this.engines.has(id)) {
            throw new EngineRegistrationError(
                `Engine '${id}' is already registered. Use replaceEngine(id, ...) to replace it.`
            );
        }
        const entry = {
            factory,
            metadata: new EngineMetadata(
                id,
                metadata.name || id,
                metadata.category || "simulator",
                metadata.capabilities || [],
                metadata.limits || {},
                metadata.version || "1.0.0"
            ),
        };
        this.engines.set(id, entry);
    }

    /**
     * Replace an already-registered engine with a new factory and metadata.
     *
     * @param {string} id - Stable engine identifier.
     * @param {Function} factory - New constructor function.
     * @param {Object} metadata - New engine metadata.
     * @throws {EngineNotFoundError} If no engine with the given id exists.
     */
    replaceEngine(id, factory, metadata = {}) {
        if (!this.engines.has(id)) {
            throw new EngineNotFoundError(
                `Engine '${id}' is not registered. Cannot replace an unregistered engine.`
            );
        }
        this.engines.delete(id);
        this.registerEngine(id, factory, metadata);
    }

    /**
     * Check whether an engine identifier is registered.
     *
     * @param {string} id - Engine identifier.
     * @returns {boolean} True if the engine is registered.
     */
    hasEngine(id) {
        return this.engines.has(id);
    }

    /**
     * Create a new engine instance of the given type.
     *
     * @param {string} id - Engine identifier.
     * @param {Object} options - Options passed to the engine constructor.
     * @returns {Object} A new engine instance.
     * @throws {EngineNotFoundError} If the engine identifier is unknown.
     */
    createEngine(id, options = {}) {
        const entry = this.engines.get(id);
        if (!entry) {
            const available = [...this.engines.keys()].join(", ") || "(none)";
            throw new EngineNotFoundError(
                `Unknown engine '${id}'. Registered engines: ${available}.`
            );
        }
        return new entry.factory(undefined, undefined, options);
    }

    /**
     * List metadata for all registered engines.
     *
     * @returns {Array<EngineMetadata>} Array of engine metadata objects.
     */
    listEngines() {
        return [...this.engines.values()].map((entry) => entry.metadata);
    }

    /**
     * Get metadata for a specific registered engine.
     *
     * @param {string} id - Engine identifier.
     * @returns {EngineMetadata} Engine metadata.
     * @throws {EngineNotFoundError} If the engine identifier is unknown.
     */
    getEngineMetadata(id) {
        const entry = this.engines.get(id);
        if (!entry) {
            throw new EngineNotFoundError(
                `Unknown engine '${id}'. Registered engines: ${[...this.engines.keys()].join(", ") || "(none)"}.`
            );
        }
        return entry.metadata;
    }

    /**
     * Get resource limits for a registered engine without instantiating it.
     * Limits are read from the metadata stored at registration time.
     *
     * @param {string} id - Engine identifier.
     * @returns {Object} Engine limits: { maxQubits, maxOperations, maxShots, ... }.
     * @throws {EngineNotFoundError} If the engine identifier is unknown.
     */
    getLimits(id) {
        const metadata = this.getEngineMetadata(id);
        return metadata.limits;
    }

    /**
     * Recommend an engine type for a given circuit. This is a heuristic:
     * circuits containing only Clifford gates (h, x, y, z, s, sdg, cx, cz,
     * swap, measure, reset) can use the stabilizer engine; circuits containing
     * non-Clifford gates (t, tdg, rx, ry, rz, u1, u3, ccx) require a universal
     * engine such as state-vector.
     *
     * The recommendation inspects the actual IR operations and never silently
     * approximates non-Clifford gates with the stabilizer engine.
     *
     * @param {Object} circuit - QuantumIR circuit object with operations array.
     * @returns {string} Recommended engine identifier.
     */
    recommendEngine(circuit) {
        if (!circuit || !Array.isArray(circuit.operations) || circuit.operations.length === 0) {
            return "state-vector";
        }
        const cliffordGates = new Set([
            "h", "x", "y", "z", "s", "sdg", "cx", "cz", "swap", "measure", "reset",
        ]);
        const hasNonClifford = circuit.operations.some(
            (op) => !cliffordGates.has(op.opcode)
        );
        if (hasNonClifford) {
            return "state-vector";
        }
        return "stabilizer";
    }
}
exports.EngineRegistry = EngineRegistry;

/**
 * Default singleton engine registry. The state-vector engine is pre-registered
 * so callers can use the registry immediately without manual registration.
 */
function createDefaultEngineRegistry() {
    const registry = new EngineRegistry();
    const StateVectorSimulator = require("./StateVectorSimulator").StateVectorSimulator;
    registry.registerEngine("state-vector", StateVectorSimulator, {
        name: "QStudio State-Vector Simulator",
        category: "simulator",
        capabilities: [
            "Exact complex state-vector (1-28 qubits)",
            "Born probabilities",
            "Bloch vectors",
            "Mid-circuit measurement with per-shot classical storage",
            "Conditional H, X, and Z operations",
            "Seedable random number generation",
            "Checkpoint/restore for step debugging",
        ],
        limits: {
            maxQubits: 28,
            maxOperations: 10000,
            maxShots: 100000,
            engineType: "state-vector",
            memoryBudgetMB: 1024,
        },
        version: "1.0.0",
    });
    const DensityMatrixSimulator = require("./DensityMatrixSimulator").DensityMatrixSimulator;
    registry.registerEngine("density-matrix", DensityMatrixSimulator, {
        name: "QStudio Density-Matrix Simulator",
        category: "simulator",
        capabilities: [
            "Exact density-matrix (mixed states, 1-10 qubits)",
            "Born probabilities from diagonal",
            "Bloch vectors from reduced density matrices",
            "Mid-circuit measurement with collapse",
            "Conditional H, X, and Z operations",
            "Seedable random number generation",
            "Checkpoint/restore for step debugging",
            "Hermiticity, trace, and purity validation",
        ],
        limits: {
            maxQubits: 10,
            maxOperations: 1000,
            maxShots: 10000,
            engineType: "density-matrix",
            memoryBudgetMB: 256,
        },
        version: "1.0.0",
    });
    const StabilizerSimulator = require("./StabilizerSimulator").StabilizerSimulator;
    registry.registerEngine("stabilizer", StabilizerSimulator, {
        name: "QStudio Stabilizer Simulator",
        category: "simulator",
        capabilities: [
            "Stabilizer (Clifford) simulation via Gottesman-Knill theorem",
            "Polynomial scaling O(n^2) per gate, O(n^2) per single-qubit measurement",
            "Exact simulation of Clifford circuits (no approximation)",
            "Configurable qubit limit (default 100)",
            "Seedable random number generation",
            "Checkpoint/restore for step debugging",
        ],
        limits: {
            maxQubits: 100,
            maxOperations: 10000,
            maxShots: 100000,
            engineType: "stabilizer",
            memoryBudgetMB: 1024,
        },
        version: "1.0.0",
    });
    const SparseStateVectorSimulator = require("./SparseStateVectorSimulator").SparseStateVectorSimulator;
    registry.registerEngine("sparse-state-vector", SparseStateVectorSimulator, {
        name: "QStudio Sparse State-Vector Simulator",
        category: "simulator",
        capabilities: [
            "Sparse state-vector simulation (stores only non-zero amplitudes)",
            "Supports all 19 opcodes including non-Clifford gates",
            "Automatic fallback to dense when sparsity is lost (subject to memory budget)",
            "Configurable sparsity threshold and max sparse size",
            "Seedable random number generation",
            "Checkpoint/restore for step debugging",
        ],
        limits: {
            maxQubits: 28,
            maxOperations: 10000,
            maxShots: 100000,
            engineType: "sparse-state-vector",
            memoryBudgetMB: 1024,
        },
        version: "1.0.0",
    });
    return registry;
}
exports.defaultEngineRegistry = createDefaultEngineRegistry();
