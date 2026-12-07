# mock-mysql (test only)

An empty, in-memory MySQL-compatible server (go-mysql-server). It exists only so the
sales entity service starts on Choreo for testing the `/as-user` routes: the service
connects to and pings a database at startup, but `/as-user` routes never query it.

- Accepts any user and password. Holds no data; everything is lost on restart.
- Listens on `PORT` (default 3306). Database name: `MOCK_DB_NAME` (default `sales_mock`).
- Integration routes that read the sync database (`/customer-search` with
  `isRealTime: false`) fail against it, because it has no tables.

Do not use it for anything but tests.
