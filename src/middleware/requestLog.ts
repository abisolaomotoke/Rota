import crypto from "node:crypto";
import type { Request, Response, NextFunction } from "express";
import type { AuthedRequest } from "./auth.js";

// Gives every request an id, sends it back in the X-Request-Id header,
// and writes ONE log line when the response is finished.
// It never logs bodies, headers, passwords or tokens.
export function requestLog(req: Request, res: Response, next: NextFunction) {
    const requestId = crypto.randomUUID();
    const started = process.hrtime.bigint();
    res.setHeader("X-Request-Id", requestId);

    res.on("finish", () => {
        const ms = Number(process.hrtime.bigint() - started) / 1_000_000;
        const status = res.statusCode;
        const line = {
            time: new Date().toISOString(),
            requestId,
            userId: (req as AuthedRequest).userId ?? null,
            method: req.method,
            path: req.originalUrl.split("?")[0], // the query string is cut off
            status,
            ms: Math.round(ms),
            result: status < 400 ? "ok" : status < 500 ? "client_error" : "server_error",
        };
        console.log(JSON.stringify(line));
    });

    next();
}