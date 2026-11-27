const res = await fetch("http://localhost:3000/auth/signup", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
        name: "Ada Test",
        email: "ada@example.com",
        password: "password123",
    }),
});

console.log("Status:", res.status);
console.log(await res.json());