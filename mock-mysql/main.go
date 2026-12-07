// Copyright (c) 2026, WSO2 LLC. (https://www.wso2.com). All Rights Reserved.
//
// This software is the property of WSO2 LLC. and its suppliers, if any.
// Dissemination of any information or reproduction of any material contained
// herein in any form is strictly forbidden, unless permitted by WSO2 expressly.
// You may not alter or remove any copyright or other notice from copies of this content.

// mock-mysql is a throwaway, in-memory MySQL-compatible server for testing the
// sales entity service's /as-user routes on Choreo. The entity service connects
// to a database and pings it at startup, but /as-user routes never query it, so
// an empty database is enough. Nothing is persisted; data is lost on restart.
// Not for anything but tests.
package main

import (
	"fmt"
	"log"
	"os"

	sqle "github.com/dolthub/go-mysql-server"
	"github.com/dolthub/go-mysql-server/memory"
	"github.com/dolthub/go-mysql-server/server"
	"github.com/dolthub/go-mysql-server/sql"
)

func env(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}

func main() {
	dbName := env("MOCK_DB_NAME", "sales_mock")
	address := fmt.Sprintf("0.0.0.0:%s", env("PORT", "3306"))

	provider := memory.NewDBProvider(memory.NewDatabase(dbName))
	engine := sqle.NewDefault(provider)

	// No user accounts are set up, so the server accepts any user and password.
	// It holds no data, so that is acceptable for a test-only component.
	s, err := server.NewServer(server.Config{Protocol: "tcp", Address: address},
		engine, sql.NewContext, memory.NewSessionBuilder(provider), nil)
	if err != nil {
		log.Fatalf("creating server: %v", err)
	}
	log.Printf("mock MySQL listening on %s, database %q (in memory, test only)", address, dbName)
	if err := s.Start(); err != nil {
		log.Fatalf("server stopped: %v", err)
	}
}
