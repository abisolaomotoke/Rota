import type { Response, NextFunction } from "express";
import { prisma } from "../lib/db.js";
import type { AuthedRequest } from "./auth.js";

type RoleName = "OWNER" | "MANAGER" | "STAFF";

export interface TeamRequest extends AuthedRequest {
    teamId?: string;
    role?: RoleName;
}

// Use it like: requireTeamRole("OWNER", "MANAGER")
export function requireTeamRole(...allowed: RoleName[]) {
    return async (req: TeamRequest, res: Response, next: NextFunction) => {
        const teamId = String(req.params.teamId);

        // 1. Is this person a member of this team?
        const membership = await prisma.membership.findUnique({
            where: { userId_teamId: { userId: req.userId!, teamId } },
        });
        if (!membership) {
            return res.status(404).json({ error: "Team not found" });
        }

        // 2. Does their role allow this action?
        if (!allowed.includes(membership.role as RoleName)) {
            return res.status(403).json({ error: "Not allowed" });
        }

        req.teamId = teamId;
        req.role = membership.role as RoleName;
        next();
    };
}