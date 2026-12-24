// How two linked patients are related. The link is made when a patient is registered (the new
// patient keeps what the existing patient is to them) or from the patient banner. Read from the other side the word turns
// around (Parent becomes Child), so each patient shows what the other one is to them.

/** Offered when linking patients: at registration and from the patient banner. */
export const RELATIONSHIP_CHIPS = ["Brother", "Sister", "Parent", "Child", "Spouse", "Relative", "Friend", "Other"];

/** Who may link patients: those who can register or edit them. */
export const LINK_PERMS = ["patients.create", "patients.edit"];

export interface RelatedPatient {
  id: string;
  udid: string | null;
  name: string;
  /** What this person is to the patient being viewed; "" when not recorded. */
  relation: string;
  /** Set for a link made from the banner, which can be removed there. */
  linkId?: string;
}

const isMale = (sex: string | null | undefined) => /^m/i.test(sex ?? "");
const isFemale = (sex: string | null | undefined) => /^f/i.test(sex ?? "");
const bySex = (sex: string | null | undefined, male: string, female: string, other: string) =>
  isMale(sex) ? male : isFemale(sex) ? female : other;

/**
 * `relation` is what A is to B; returns what B (of this sex) is to A.
 * A word typed by hand that has no known opposite falls back to "Relative".
 */
export function oppositeRelation(relation: string | null | undefined, sex: string | null | undefined): string {
  const r = (relation ?? "").trim().toLowerCase();
  if (!r) return "";
  switch (r) {
    case "brother": case "sister": case "sibling": return bySex(sex, "Brother", "Sister", "Sibling");
    case "parent": return "Child";
    case "child": return "Parent";
    case "father": case "mother": return bySex(sex, "Son", "Daughter", "Child");
    case "son": case "daughter": return bySex(sex, "Father", "Mother", "Parent");
    case "husband": case "wife": return bySex(sex, "Husband", "Wife", "Spouse");
    case "uncle": case "aunt": return bySex(sex, "Nephew", "Niece", "Relative");
    case "nephew": case "niece": return bySex(sex, "Uncle", "Aunt", "Relative");
    case "grandfather": case "grandmother": case "grandparent": return bySex(sex, "Grandson", "Granddaughter", "Grandchild");
    case "grandson": case "granddaughter": case "grandchild": return bySex(sex, "Grandfather", "Grandmother", "Grandparent");
    case "spouse": case "friend": case "cousin": case "neighbour": case "colleague": case "other":
      return r.charAt(0).toUpperCase() + r.slice(1);
    default: return "Relative";
  }
}
