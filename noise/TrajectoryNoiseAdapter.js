"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.TrajectoryNoiseAdapter = void 0;

/**
 * TrajectoryNoiseAdapter — applies quantum noise channels to pure-state
 * trajectories via Kraus operator sampling.
 *
 * Wraps an existing NoiseModel instance and provides the three-step
 * trajectory update for each noisy gate:
 *
 *   1. Compute p_k = ‖E_k |ψ⟩‖² = ⟨ψ|E_k†E_k|ψ⟩ for each Kraus operator E_k
 *   2. Sample outcome k according to the probability distribution {p_k}
 *   3. Update |ψ'⟩ = E_k |ψ⟩ / √p_k (renormalize)
 *
 * Zero-probability outcomes are never sampled. The adapter reuses the
 * existing NoiseModel.getKrausOperators() output, so no new channel
 * implementations are needed.
 */
class TrajectoryNoiseAdapter {
    /**
     * @param {Object} noiseModel - A NoiseModel instance (BitFlipChannel,
     *   PhaseFlipChannel, DepolarizingChannel, AmplitudeDampingChannel, etc.)
     */
    constructor(noiseModel) {
        if (!noiseModel || typeof noiseModel.getKrausOperators !== "function") {
            throw new Error("TrajectoryNoiseAdapter requires a NoiseModel instance with getKrausOperators().");
        }
        this.noiseModel = noiseModel;
        this.krausOps = noiseModel.getKrausOperators(0);
        if (!Array.isArray(this.krausOps) || this.krausOps.length === 0) {
            throw new Error("NoiseModel.getKrausOperators() must return a non-empty array of Kraus operators.");
        }
    }

    // ------------------------------------------------------------------
    // Probability computation
    // ------------------------------------------------------------------

    /**
     * Compute p_k = ‖E_k |ψ⟩‖² for each Kraus operator acting on the
     * given qubit of the current pure state.
     *
     * For each pair {i, j = i ^ (1 << targetQubit)} where bit targetQubit
     * of i is 0:
     *   new α_i = E[0][0]·α_i + E[0][1]·α_j
     *   new α_j = E[1][0]·α_i + E[1][1]·α_j
     *
     * p_k = Σ |new α|² over all amplitudes (before normalization).
     *
     * @param {Float64Array} real - State vector real parts
     * @param {Float64Array} imaginary - State vector imaginary parts
     * @param {number} qubits - Total number of qubits
     * @param {number} targetQubit - Qubit index to apply noise to
     * @returns {Array<{k: number, prob: number, krausOp: Array<number>}>}
     */
    computeProbabilities(real, imaginary, qubits, targetQubit) {
        const bit = 1 << targetQubit;
        const size = real.length;
        const results = [];

        for (let k = 0; k < this.krausOps.length; k++) {
            const E = this.krausOps[k];
            const e00r = E[0], e00i = E[1];
            const e01r = E[2], e01i = E[3];
            const e10r = E[4], e10i = E[5];
            const e11r = E[6], e11i = E[7];

            let prob = 0;
            // Process each pair {i, j} where bit of i is 0
            for (let base = 0; base < size; base += bit << 1) {
                for (let offset = 0; offset < bit; offset++) {
                    const i = base + offset;
                    const j = i | bit;
                    const r0 = real[i], im0 = imaginary[i];
                    const r1 = real[j], im1 = imaginary[j];
                    // new_alpha_i = E00 * alpha_i + E01 * alpha_j
                    const nr0 = e00r * r0 - e00i * im0 + e01r * r1 - e01i * im1;
                    const ni0 = e00r * im0 + e00i * r0 + e01r * im1 + e01i * r1;
                    // new_alpha_j = E10 * alpha_i + E11 * alpha_j
                    const nr1 = e10r * r0 - e10i * im0 + e11r * r1 - e11i * im1;
                    const ni1 = e10r * im0 + e10i * r0 + e11r * im1 + e11i * r1;
                    prob += nr0 * nr0 + ni0 * ni0 + nr1 * nr1 + ni1 * ni1;
                }
            }
            results.push({ k, prob: Math.max(0, Math.min(1, prob)), krausOp: E });
        }
        return results;
    }

    /**
     * Sample a Kraus outcome k from the computed probabilities using the
     * provided RNG.
     *
     * @param {Array<{k:number, prob:number}>} probabilities - Output of computeProbabilities
     * @param {Function} rng - Random number generator returning [0, 1)
     * @returns {number} The selected Kraus index k
     */
    sampleOutcome(probabilities, rng) {
        const random = rng || Math.random;
        let total = 0;
        for (const p of probabilities) total += p.prob;
        if (total <= 0) {
            // Should not happen for valid Kraus operators (completeness:
            // Σ p_k = 1). Fall back to uniform selection.
            return probabilities[Math.floor(random() * probabilities.length)].k;
        }
        const threshold = random() * total;
        let cumulative = 0;
        for (const p of probabilities) {
            cumulative += p.prob;
            if (threshold < cumulative) return p.k;
        }
        // Floating-point guard: return last outcome if threshold >= total
        return probabilities[probabilities.length - 1].k;
    }

    /**
     * Apply Kraus operator E_k to qubit targetQubit of the state vector,
     * then renormalize by 1/√p_k.
     *
     * @param {Float64Array} real - State vector real parts (modified in place)
     * @param {Float64Array} imaginary - State vector imaginary parts (modified in place)
     * @param {number} qubits - Total number of qubits
     * @param {number} targetQubit - Qubit index to apply noise to
     * @param {number} k - Selected Kraus index
     * @param {number} probability - Pre-computed p_k for this outcome
     * @returns {number} The probability p_k that was used
     */
    applyKraus(real, imaginary, qubits, targetQubit, k, probability) {
        const E = this.krausOps[k];
        const bit = 1 << targetQubit;
        const size = real.length;
        const e00r = E[0], e00i = E[1];
        const e01r = E[2], e01i = E[3];
        const e10r = E[4], e10i = E[5];
        const e11r = E[6], e11i = E[7];

        // Apply E_k to each amplitude pair {i, j = i ^ bit}
        for (let base = 0; base < size; base += bit << 1) {
            for (let offset = 0; offset < bit; offset++) {
                const i = base + offset;
                const j = i | bit;
                const r0 = real[i], im0 = imaginary[i];
                const r1 = real[j], im1 = imaginary[j];
                real[i] = e00r * r0 - e00i * im0 + e01r * r1 - e01i * im1;
                imaginary[i] = e00r * im0 + e00i * r0 + e01r * im1 + e01i * r1;
                real[j] = e10r * r0 - e10i * im0 + e11r * r1 - e11i * im1;
                imaginary[j] = e10r * im0 + e10i * r0 + e11r * im1 + e11i * r1;
            }
        }

        // Renormalize by 1/√p_k
        if (probability > 0) {
            const scale = 1 / Math.sqrt(probability);
            for (let i = 0; i < size; i++) {
                real[i] *= scale;
                imaginary[i] *= scale;
            }
        }

        return probability;
    }

    /**
     * Full trajectory step: compute probabilities, sample outcome, apply
     * Kraus operator, and renormalize.
     *
     * @param {Float64Array} real - State vector real parts (modified in place)
     * @param {Float64Array} imaginary - State vector imaginary parts (modified in place)
     * @param {number} qubits - Total number of qubits
     * @param {number} targetQubit - Qubit index to apply noise to
     * @param {Function} rng - Random number generator
     * @returns {{k: number, probability: number}} The selected outcome and its probability
     */
    apply(real, imaginary, qubits, targetQubit, rng) {
        const probabilities = this.computeProbabilities(real, imaginary, qubits, targetQubit);
        const k = this.sampleOutcome(probabilities, rng);
        const probability = probabilities[k].prob;
        this.applyKraus(real, imaginary, qubits, targetQubit, k, probability);
        return { k, probability };
    }
}

exports.TrajectoryNoiseAdapter = TrajectoryNoiseAdapter;
