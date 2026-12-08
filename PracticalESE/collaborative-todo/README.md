# Collaborative To-Do List

A real-time collaborative To-Do application built with Node.js and WebSockets (`ws`).

## Features
- **Live updates**: Adding, completing, editing, and deleting tasks broadcasts immediately to all connected clients.
- **Online presence indicators**: Shows active collaborators, online count, and editing status in real time.
- **Disconnect resynchronisation**: Each mutation increments a monotonic server sequence number (`seq`) and appends to an event log. When a client reconnects and sends its `lastSeq`, the server responds with a `resync` payload containing `missedCount`, `missedEvents`, the full synced `todos` list, and updated task counts (`total`, `active`, `completed`).
- **Offline simulation**: Includes a **Simulate Disconnect / Reconnect & Resync** button in the UI so you can test missed-update catch-up across browser tabs.

## Run
```bash
npm install
npm start
```
Open `http://localhost:3000` in two browser tabs.

## Test
```bash
npm test
```
