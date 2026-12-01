import { NextRequest } from "next/server";
import { isAdminRequest } from "./admin-auth";
import { userCodeFromRequest } from "./user-auth";
import { BanDinhSettings } from "./ban-dinh";

export function canViewBanDinh(request: NextRequest, settings: BanDinhSettings) {
  const admin = isAdminRequest(request) || userCodeFromRequest(request) === "ADMIN";
  return settings.adminOnly ? admin : settings.visible;
}
