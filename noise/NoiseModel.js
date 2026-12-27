"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.NoiseModel = void 0;

/**
 * Base class for quantum noise channels.
 *
 * A noise channel is a completely positive trace-preserving (CPTP) map
 * acting on a density matrix. It is represented by Kraus operators {E_k}
 * such that:
 *
 *   ρ' = Σ_k E_k ρ E_k†,   with Σ_k E_k†E_k = I
 *
 * Each concrete noise model implements getKrausOperators(qubit) which
 * returns the 2x2 complex Kraus matrices for a single qubit. The
 * apply() method tensors these with identity on all other qubits and
 * applies the channel to the full density matrix.
 *
 * State representation: two Float64Arrays `real` and `imaginary` of
 * length 4^n, where element ρ[i][j] is stored at index i * dim + j
 * (dim = 2^n).
 */
class NoiseModel {
    /**
     * @param {Object} params - Noise model parameters (model-specific).
     */
    constructor(params = {}) {
        this.params = params;
        this.validateParams(params);
    }

    /**
     * Validate noise model parameters. Subclasses should override.
     * @param {Object} params - Parameters to validate.
     * @throws {Error} If parameters are invalid.
     */
    validateParams(params) {
        // Base class: no validation. Subclasses override.
    }

    /**
     * Get the Kraus operators for a single qubit.
     * Each Kraus operator is a 2x2 complex matrix represented as
     * [[r00, i00, r01, i01, r10, i10, r11, i11]] (flat array of 8 numbers).
     *
     * @param {number} qubit - Qubit index (for parameterized gates).
     * @returns {Array<Array<number>>} Array of Kraus operators.
     */
    getKrausOperators(qubit) {
        throw new Error("getKrausOperators() must be implemented by subclass.");
    }

    /**
     * Get the noise model identifier.
     * @returns {string} Noise model id (e.g., "bit-flip", "depolarizing").
     */
    getId() {
        throw new Error("getId() must be implemented by subclass.");
    }

    /**
     * Get a human-readable description of the noise model.
     * @returns {string} Description.
     */
    getDescription() {
        return this.getId();
    }

    /**
     * Apply the noise channel to the density matrix.
     *
     * For a single target qubit, this computes:
     *   ρ' = Σ_k (E_k ⊗ I_{rest}) ρ (E_k ⊗ I_{rest})†
     *
     * For multiple target qubits, independent noise is applied to each
     * target qubit. Because Kraus operators on different qubits commute,
     * sequential application is mathematically equivalent to the full
     * tensor-product channel:
     *   ρ' = Σ_{k1,...,km} (E_{k1} ⊗ ... ⊗ E_{km}) ρ (E_{k1} ⊗ ... ⊗ E_{km})†
     * where each E_{ki} acts on its respective target qubit with identity
     * elsewhere. This is computed by applying the channel to each target
     * qubit in sequence, avoiding construction of enormous full-system
     * Kraus matrices.
     *
     * Qubit ordering: qubit 0 is the least significant bit (LSB). Element
     * ρ[i][j] is stored at index i * dim + j (dim = 2^qubits).
     *
     * @param {Float64Array} rhoReal - Real part of density matrix (length dim*dim).
     * @param {Float64Array} rhoImag - Imaginary part of density matrix (length dim*dim).
     * @param {number} qubits - Total number of qubits.
     * @param {number[]} targetQubits - Qubit indices to apply noise to.
     * @returns {{ real: Float64Array, imag: Float64Array }} The noisy density matrix.
     */
    apply(rhoReal, rhoImag, qubits, targetQubits) {
        const dim = 1 << qubits;
        const size = dim * dim;

        // Start from the input state. We apply the channel to each target
        // qubit in sequence; for independent channels on different qubits,
        // sequential application equals the tensor-product channel.
        let currentReal = new Float64Array(rhoReal);
        let currentImag = new Float64Array(rhoImag);

        const krausOps = this.getKrausOperators(0); // Same for all qubits

        for (const targetQubit of targetQubits) {
            const nextReal = new Float64Array(size);
            const nextImag = new Float64Array(size);

            // Accumulate Σ_k E_k(q) current E_k(q)† for this qubit.
            for (const k of krausOps) {
                this._applyKrausOperatorSingleQubit(
                    currentReal, currentImag, nextReal, nextImag, k, qubits, targetQubit
                );
            }

            currentReal = nextReal;
            currentImag = nextImag;
        }

        return { real: currentReal, imag: currentImag };
    }

    /**
     * Apply a single Kraus operator E to qubit `qubit` of the density matrix.
     *
     * Computes: temp = E_full ρ E_full† where E_full = I ⊗ ... ⊗ E ⊗ ... ⊗ I
     * (E on qubit `qubit`, identity elsewhere).
     *
     * @param {Float64Array} rhoReal - Input density matrix real part.
     * @param {Float64Array} rhoImag - Input density matrix imaginary part.
     * @param {Float64Array} outReal - Output real part (accumulated).
     * @param {Float64Array} outImag - Output imaginary part (accumulated).
     * @param {Array<number>} E - 2x2 complex matrix [r00,i00,r01,i01,r10,i10,r11,i11].
     * @param {number} qubits - Total number of qubits.
     * @param {number} targetQubit - Qubit index to apply E to.
     */
    _applyKrausOperatorSingleQubit(rhoReal, rhoImag, outReal, outImag, E, qubits, targetQubit) {
        const bit = 1 << targetQubit;
        const dim = 1 << qubits;
        const size = dim * dim;

        // E matrix elements: E[a][b] for a,b in {0,1}
        // Flat array: [r00,i00, r01,i01, r10,i10, r11,i11]
        const e00r = E[0], e00i = E[1];
        const e01r = E[2], e01i = E[3];
        const e10r = E[4], e10i = E[5];
        const e11r = E[6], e11i = E[7];

        // Helper: E[row_q][col_q]
        const e = (row_q, col_q) => {
            if (row_q === 0 && col_q === 0) return [e00r, e00i];
            if (row_q === 0 && col_q === 1) return [e01r, e01i];
            if (row_q === 1 && col_q === 0) return [e10r, e10i];
            return [e11r, e11i]; // row_q === 1 && col_q === 1
        };

        // For each (i, j) matrix element:
        // ρ'[i][j] = Σ_{a_q,b_q} E[i_q][a_q] × ρ[i'][j'] × conj(E[j_q][b_q])
        // where i' = i with bit q = a_q, j' = j with bit q = b_q
        for (let i = 0; i < dim; i++) {
            const i_q = (i & bit) ? 1 : 0;
            const i_rest = i & ~bit;
            const iRow = i * dim;

            for (let j = 0; j < dim; j++) {
                const j_q = (j & bit) ? 1 : 0;
                const j_rest = j & ~bit;

                let accR = 0;
                let accI = 0;

                // Sum over a_q, b_q
                for (let a_q = 0; a_q < 2; a_q++) {
                    const [e_ia_r, e_ia_i] = e(i_q, a_q);

                    const i_prime = i_rest | (a_q << targetQubit);
                    const i_primeRow = i_prime * dim;

                    for (let b_q = 0; b_q < 2; b_q++) {
                        const [e_jb_r, e_jb_i] = e(j_q, b_q);
                        const ce_jb_r = e_jb_r;
                        const ce_jb_i = -e_jb_i;

                        const j_prime = j_rest | (b_q << targetQubit);
                        const rho_r = rhoReal[i_primeRow + j_prime];
                        const rho_i = rhoImag[i_primeRow + j_prime];

                        // E[i_q][a_q] × ρ[i'][j'] × conj(E[j_q][b_q])
                        // = (e_ia_r + i*e_ia_i) × (rho_r + i*rho_i) × (ce_jb_r + i*ce_jb_i)
                        // First: (e_ia_r + i*e_ia_i) × (rho_r + i*rho_i)
                        const t1r = e_ia_r * rho_r - e_ia_i * rho_i;
                        const t1i = e_ia_r * rho_i + e_ia_i * rho_r;
                        // Then: (t1r + i*t1i) × (ce_jb_r + i*ce_jb_i)
                        accR += t1r * ce_jb_r - t1i * ce_jb_i;
                        accI += t1r * ce_jb_i + t1i * ce_jb_r;
                    }
                }

                outReal[iRow + j] += accR;
                outImag[iRow + j] += accI;
            }
        }
    }
}

exports.NoiseModel = NoiseModel;
