# Registration Form & React Testing Library Tests

A React registration form component and its automated test suite using Vitest and React Testing Library (`@testing-library/react` + `@testing-library/user-event`).

## Covered Scenarios
1. **Validation errors**: Missing required fields, invalid email format, password shorter than 8 characters, and mismatched password confirmation.
2. **Successful submission**: Disables submit while pending, sends a `POST /api/register` JSON request, displays the confirmation banner, and resets form inputs.
3. **Mocked API failures**: Handles both HTTP error responses (e.g., `409 Conflict`) and rejected network requests, displaying an accessible alert banner.

## Install & Run Tests
```bash
npm install
npm test
```

## Run Dev Server
```bash
npm run dev
```
