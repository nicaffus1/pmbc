export const prayerCategories = ["Health & Healing","Family & Relationships","Spiritual Growth","Salvation","Provision & Work","Grief & Comfort","Church & Missions","Other"];

export function prayerAdministrator(profile) {
  if (profile?.status !== "approved") return "";
  if (profile.role === "admin") return "Church Administrator";
  return Array.isArray(profile.pagePermissions) && profile.pagePermissions.includes("prayer") ? "Prayer Administrator" : "";
}
