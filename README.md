# Redis Mastery Lab

A NestJS learning project for practical Redis patterns. It uses a small in-memory product catalog so the examples can focus on Redis behavior instead of database setup.

## Architecture

- `RedisModule` owns a shared `node-redis` client. It connects during Nest module initialization and quits during shutdown. `REDIS_URL` selects the Redis endpoint.
- `ProductsModule` implements cache-aside reads and lock-guarded price updates. The product cache uses a 30-second TTL. A token-owned Redis lock prevents concurrent cache rebuilds; reads double-check after acquiring the lock, renew the lock while work is in flight, and use Lua scripts to fence cache writes and invalidations to the current lock owner.
- `RateLimitingModule` exposes fixed-window, sliding-window log, sliding-window counter, and combined IP/user limit examples. Redis Lua scripts perform each counter/window update atomically.
- `PubSubModule` subscribes to the `order.created` channel at startup, logs received messages, and publishes messages through a controller. Pub/Sub uses a dedicated duplicated Redis subscriber connection and the shared client for publishing.
- The app enables Nest shutdown hooks so Redis connections close with the application.

The product source is an in-memory array containing products `1` (Keyboard) and `2` (Mouse). Updates do not survive a restart. `data/products.json` is sample data and is not loaded by the application.

## Redis concepts implemented

- Cache-aside lookup and 30-second cache TTL
- Cache invalidation after product updates
- Stampede protection with a token-owned distributed lock, double-checking, lock renewal, and bounded waiting
- Lua compare-and-act scripts for lock release, lock renewal, fenced cache writes, and cache invalidation
- Fixed-window, sliding-window log, sliding-window counter, and IP plus user rate limiting
- Redis Pub/Sub with an order-created publisher and subscriber

Redis Streams, persistence, and a database-backed product source are not implemented.

## Requirements and setup

- Node.js (current LTS recommended)
- pnpm
- Docker, or another Redis server

Start Redis with Docker:

```bash
docker run -d --name redis-lab -p 6379:6379 redis:7
```

Install and start the app:

```bash
git clone https://github.com/muhamed-mustafa/redis-mastery-lab.git
cd redis-mastery-lab
pnpm install
pnpm start:dev
```

The app listens on port `8000` by default. Redis must be reachable during app startup because both the shared client and Pub/Sub subscriber connect as Nest modules initialize. The repository does not include Docker Compose or automatic `.env` loading.

### Environment variables

| Variable    | Default                  | Purpose              |
| ----------- | ------------------------ | -------------------- |
| `PORT`      | `8000`                   | HTTP listen port     |
| `REDIS_URL` | `redis://localhost:6379` | Redis connection URL |

Set these in the shell before starting the app. For example, in PowerShell:

```powershell
$env:PORT = "8000"
$env:REDIS_URL = "redis://localhost:6379"
pnpm start:dev
```

## Endpoints

| Method  | Path                                    | Purpose                                                                                                                                           |
| ------- | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`   | `/`                                     | Nest starter greeting                                                                                                                             |
| `GET`   | `/products/:id`                         | Read a product through cache-aside. Returns 404 for an unknown product and 503 if the cache lock cannot be acquired in time.                      |
| `PATCH` | `/products/:id`                         | Update a product price and invalidate its cache. Send `{ "price": 1500 }`. Returns 404 for an unknown product and 503 if the lock is unavailable. |
| `GET`   | `/rate-limiting/test`                   | Fixed-window example; requires an `x-user-id` header. Default limit: 5 requests per 60 seconds per user.                                          |
| `GET`   | `/rate-limiting/sliding-window-log`     | Sliding-window log example; requires `x-user-id`.                                                                                                 |
| `GET`   | `/rate-limiting/sliding-window-counter` | Weighted sliding-window counter example; requires `x-user-id`.                                                                                    |
| `GET`   | `/rate-limiting/ip-user`                | Applies separate limits of 100 requests per IP and 50 per user per 60 seconds; requires `x-user-id`.                                              |
| `POST`  | `/pub-sub/publish/order-created`        | Publish the non-empty `message` string from `{ "message": "..." }` to the `order.created` channel. Returns the subscriber count.                  |

Rate-limited requests receive HTTP 429 when denied and HTTP 400 when the required user ID is missing. The Pub/Sub subscriber logs received order events to the application console.

Examples:

```bash
curl http://localhost:8000/products/1
curl -X PATCH http://localhost:8000/products/1 -H "Content-Type: application/json" -d '{"price":1500}'
curl -H "x-user-id: learner-1" http://localhost:8000/rate-limiting/test
curl -X POST http://localhost:8000/pub-sub/publish/order-created -H "Content-Type: application/json" -d '{"message":"order-123"}'
```

## Scripts and verification

```bash
pnpm build             # TypeScript/Nest production build
pnpm test              # Vitest suite
pnpm test:products      # Product service tests
pnpm format:check       # Prettier check
pnpm format            # Apply Prettier formatting
```

Most tests mock Redis. The Pub/Sub publisher test is an integration test that connects to `REDIS_URL`, publishes to a unique channel, and verifies delivery, so a reachable Redis instance is required for the full suite. The Lua-focused unit tests inspect script contents or mock `eval`; they do not execute the scripts against Redis.

There is no ESLint dependency or lint script configured in this repository.

## Known limitations and planned work

- Product data is in memory and resets on restart; product update input does not have DTO-based validation.
- Cache and lock timing values are fixed in code, including the 30-second cache TTL and the 2-second read lock wait.
- Rate limiting examples use fixed limits and expose demonstration endpoints rather than applying a shared production policy or HTTP guard to business routes.
- Pub/Sub delivery is transient; the subscriber only logs events, and messages published while no subscriber is connected are not retained.
- Lua script tests do not replace testing against a real Redis server. Redis failover behavior and multi-instance deployments are not covered.
- Planned: Redis Streams, real-Redis Lua and cache consistency integration coverage, persistent product storage, configurable policies, and Docker Compose setup.

---

Built by [muhamed-mustafa](https://github.com/muhamed-mustafa).
