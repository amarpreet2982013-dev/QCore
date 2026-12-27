"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.AmplitudeDampingChannel = void 0;
const NoiseModel_1 = require("./NoiseModel");

/**
 * Amplitude damping channel.
 *
 * Models energy dissipation from a qubit to its environment:
 *
 *   ρ' = E₀ ρ E₀† + E₁ ρ E₁†
 *
 * Kraus operators:
 *   E₀ = [[1, 0], [0, √(1-γ)]]
 *   E₁ = [[0, √γ], [0, 0]]
 *
 * Parameters:
 *   gamma - Damping probability, must be in [0, 1].
 *     γ = 0: No damping (identity channel).
 *     γ = 1: Complete damping to ground state (ρ → |0⟩⟨0|).
 *     γ = 1 - exp(-t/T1): Physical damping with time constant T1.
 *
 * @example
 * const noise = new AmplitudeDampingChannel({ gamma: 0.01 });
 * const result = noise.apply(rhoReal, rhoImag, numQubits, [0]);
 */
class AmplitudeDampingChannel extends NoiseModel_1.NoiseModel {
    constructor(params = {}) {
        super(params);
        this.gamma = params.gamma ?? 0;
    }
    validateParams(params) {
        const gamma = params.gamma ?? 0;
        if (typeof gamma !== "number" || !isFinite(gamma) || gamma < 0 || gamma > 1) {
            throw new Error(`AmplitudeDampingChannel: parameter 'gamma' must be a number in [0, 1], got ${gamma}.`);
        }
    }
    getId() {
        return "amplitude-damping";
    }
    getDescription() {
        return `Amplitude damping channel (γ = ${this.gamma})`;
    }
    getKrausOperators(qubit) {
        const gamma = this.gamma;
        const sqrt1mg = Math.sqrt(1 - gamma);
        const sqrtg = Math.sqrt(gamma);
        // E₀ = [[1, 0], [0, √(1-γ)]]
        const e0 = [1, 0, 0, 0, 0, 0, sqrt1mg, 0];
        // E₁ = [[0, √γ], [0, 0]]
        const e1 = [0, 0, sqrtg, 0, 0, 0, 0, 0];
        return [e0, e1];
    }
}
exports.AmplitudeDampingChannel = AmplitudeDampingChannel;
