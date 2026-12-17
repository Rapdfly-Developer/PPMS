// No surgery without its laterality: the eye is needed to advise one, to proceed for eligibility,
// to shift the file to OT and to begin the operation.
export const SURGERY_EYES = ["RE", "LE", "OU"] as const;
export const isSurgeryEye = (x: string | null | undefined): boolean => !!x && (SURGERY_EYES as readonly string[]).includes(x);
export const EYE_NEEDED = "Select the eye for the surgery (RE, LE or OU).";
