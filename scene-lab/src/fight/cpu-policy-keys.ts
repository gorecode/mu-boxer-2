/**
 * The supported CPU policy keys (#530): the one list the descriptor registry
 * validates `policy` against and the policy table is typed by, so a descriptor
 * can never name a policy no CPU seat can create.
 */
export const CPU_POLICY_KEYS = ['worker', 'officer', 'animator', 'slider', 'bandit', 'grandma', 'angelika'] as const;

export type CpuPolicyKey = (typeof CPU_POLICY_KEYS)[number];

/** Membership by value, so an inherited name such as `constructor` is not a policy key. */
export function isCpuPolicyKey(value: unknown): value is CpuPolicyKey {
  return typeof value === 'string' && (CPU_POLICY_KEYS as readonly string[]).includes(value);
}
