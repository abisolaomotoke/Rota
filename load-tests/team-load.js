import http from "k6/http";
import { check, sleep } from "k6";

// Settings come from the command line, so no passwords are written in this file.
const BASE = __ENV.BASE_URL || "http://localhost:3000";
const TARGET = __ENV.TARGET || "feed"; // "feed" or "shifts"

export const options = {
    stages: [
        { duration: "10s", target: 200 }, // ramp up to 200 users
        { duration: "30s", target: 200 }, // hold 200 users
        { duration: "5s", target: 0 }, // ramp down
    ],
    thresholds: {
        http_req_failed: ["rate<0.01"], // fewer than 1% errors
        http_req_duration: ["p(95)<500"], // 95% of requests under 500 ms
    },
};

// Runs ONCE before the test: log in, and get some shifts ready
export function setup() {
    const headersJson = { "Content-Type": "application/json" };
    const login = http.post(
        `${BASE}/auth/login`,
        JSON.stringify({ email: __ENV.EMAIL, password: __ENV.PASSWORD }),
        { headers: headersJson }
    );
    if (login.status !== 200) {
        throw new Error(`login failed with status ${login.status}`);
    }
    const token = login.json("token");
    const teamId = __ENV.TEAM_ID;
    const auth = { headers: { ...headersJson, Authorization: `Bearer ${token}` } };

    // For the shifts test, make sure the team has 50 shifts
    if (TARGET === "shifts") {
        const existing = http.get(`${BASE}/teams/${teamId}/shifts`, auth).json("shifts").length;
        for (let i = existing; i < 50; i++) {
            const start = new Date(Date.UTC(2027, 0, 1 + i, 9));
            const end = new Date(Date.UTC(2027, 0, 1 + i, 17));
            http.post(
                `${BASE}/teams/${teamId}/shifts`,
                JSON.stringify({ startsAt: start.toISOString(), endsAt: end.toISOString() }),
                auth
            );
        }
    }
    return { token, teamId };
}

// Runs again and again for every virtual user
export default function (data) {
    const path =
        TARGET === "shifts"
            ? `/teams/${data.teamId}/shifts`
            : `/teams/${data.teamId}/feed?limit=20`;

    const res = http.get(`${BASE}${path}`, {
        headers: { Authorization: `Bearer ${data.token}` },
    });

    check(res, { "status is 200": (r) => r.status === 200 });
    sleep(1); // each user waits 1 second between requests
}