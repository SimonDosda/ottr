//! Browsing, editing and foreign key expansion against a real Postgres.
//!
//! These tests are ignored by default. Run them against a server you can create schemas on:
//!
//! ```sh
//! PGHOST=localhost PGUSER=postgres cargo test -p ottr-core --test postgres -- --ignored
//! ```
//!
//! Each test works in its own schema, dropped when it starts and when it passes, so they can run
//! in parallel and a failed run leaves its data behind to look at.

use std::env;
use std::path::PathBuf;

use ottr_core::{Backend, ConnectOutcome};
use ottr_core::error::AppError;
use ottr_core::pg::browse::{PageRequest, TablePage};
use ottr_core::pg::edit::{CellUpdate, ColumnCells, ColumnValue, KeyValue};
use ottr_core::pg::layout::{Filter, FilterOperator, SavedLayout, Sort};
use ottr_core::pg::sandbox::{MAX_SANDBOX_ROWS, SandboxRun, StatementResult};
use ottr_core::storage::profiles::{ConnectionColor, ConnectionProfile, SslMode};
use ottr_core::storage::views::ColumnRef;
use tokio_postgres::Client;

const CONNECTION: &str = "test";

/// Companies, the entities they own, and data points about entities. Entity 3 belongs to no
/// company and data point 4 to no entity, so expansions meet NULL keys. Regions have a composite
/// key that offices reference, and staff reference their manager in the same table.
const FIXTURE: &str = "
CREATE TYPE {s}.status AS ENUM ('draft', 'published');
CREATE TABLE {s}.company (id int PRIMARY KEY, name text NOT NULL);
CREATE TABLE {s}.entity (
    id int PRIMARY KEY,
    name text,
    company_id int CONSTRAINT entity_company_fkey REFERENCES {s}.company (id)
);
CREATE TABLE {s}.datapoint (
    id int PRIMARY KEY,
    entity_id int CONSTRAINT datapoint_entity_fkey REFERENCES {s}.entity (id),
    value numeric,
    status {s}.status NOT NULL DEFAULT 'draft'
);
CREATE TABLE {s}.region (country text, code text, name text, PRIMARY KEY (country, code));
CREATE TABLE {s}.office (
    id int PRIMARY KEY,
    country text,
    code text,
    CONSTRAINT office_region_fkey FOREIGN KEY (country, code) REFERENCES {s}.region
);
CREATE TABLE {s}.staff (
    id int PRIMARY KEY,
    name text NOT NULL,
    manager_id int CONSTRAINT staff_manager_fkey REFERENCES {s}.staff (id)
);
CREATE TABLE {s}.note (id serial PRIMARY KEY, body text, status text NOT NULL DEFAULT 'new');
CREATE TABLE {s}.log (message text);

INSERT INTO {s}.company VALUES (1, 'Acme'), (2, 'Globex');
INSERT INTO {s}.entity VALUES (1, 'Alpha', 1), (2, 'Beta', 2), (3, 'Orphan', NULL);
INSERT INTO {s}.datapoint VALUES
    (1, 1, 10.5, 'draft'), (2, 2, 20, 'published'), (3, 3, NULL, 'draft'), (4, NULL, 7, 'draft'),
    (5, 1, 99, 'published');
INSERT INTO {s}.region VALUES ('FR', '75', 'Paris'), ('FR', '69', 'Lyon'), ('US', '75', 'Texas');
INSERT INTO {s}.office VALUES (1, 'FR', '75'), (2, 'US', '75'), (3, 'FR', NULL);
INSERT INTO {s}.staff VALUES (1, 'Ada', NULL), (2, 'Grace', 1), (3, 'Linus', 2);
INSERT INTO {s}.log VALUES ('hello');
";

/// A backend connected to a schema of its own, filled with `FIXTURE`.
struct Db {
    backend: Backend,
    admin: Client,
    schema: String,
    config_dir: PathBuf,
}

impl Db {
    async fn new(name: &str) -> Self {
        let schema = format!("ottr_test_{name}");
        let profile = ConnectionProfile {
            id: CONNECTION.to_owned(),
            name: "Integration tests".to_owned(),
            host: env::var("PGHOST").unwrap_or_else(|_| "localhost".to_owned()),
            port: env::var("PGPORT").map_or(5432, |p| p.parse().expect("PGPORT is a port")),
            database: env::var("PGDATABASE").unwrap_or_else(|_| "postgres".to_owned()),
            user: env::var("PGUSER").unwrap_or_else(|_| "postgres".to_owned()),
            ssl_mode: SslMode::Disable,
            color: ConnectionColor::default(),
            save_password: true,
        };
        let password = env::var("PGPASSWORD").ok();

        let admin = ottr_core::pg::connect(&profile, password.as_deref())
            .await
            .expect("Postgres is reachable with the PG* environment variables");
        admin
            .batch_execute(&format!(
                "DROP SCHEMA IF EXISTS {schema} CASCADE; CREATE SCHEMA {schema};{}",
                FIXTURE.replace("{s}", &schema)
            ))
            .await
            .unwrap();

        let config_dir = env::temp_dir().join(format!("ottr-test-{}-{name}", std::process::id()));
        let backend = Backend::new(config_dir.clone());
        backend.save_connection(profile, password).unwrap();
        assert_eq!(
            backend.connect(CONNECTION.to_owned(), None).await.unwrap(),
            ConnectOutcome::Connected
        );
        Self {
            backend,
            admin,
            schema,
            config_dir,
        }
    }

    /// `{s}` in `sql` stands for the test's schema.
    fn sql(&self, sql: &str) -> String {
        sql.replace("{s}", &self.schema)
    }

    async fn page(&self, sql: &str, offset: u32, limit: u32) -> Result<TablePage, AppError> {
        let request = PageRequest {
            sql: self.sql(sql),
            offset,
            limit,
        };
        self.backend.fetch_table_page(CONNECTION, request).await
    }

    async fn run_sql(&self, sql: &str) -> Result<SandboxRun, AppError> {
        self.backend.run_sql(CONNECTION, &self.sql(sql)).await
    }

    async fn rows(&self, sql: &str) -> Vec<Vec<Option<String>>> {
        self.page(sql, 0, 1000).await.unwrap().rows
    }

    async fn finish(self) {
        self.admin
            .batch_execute(&format!("DROP SCHEMA {} CASCADE", self.schema))
            .await
            .unwrap();
        let _ = std::fs::remove_dir_all(&self.config_dir);
    }
}

fn row(values: &[Option<&str>]) -> Vec<Option<String>> {
    values.iter().map(|v| v.map(str::to_owned)).collect()
}

fn names(page: &TablePage) -> Vec<&str> {
    page.columns.iter().map(|c| c.name.as_str()).collect()
}

fn key(column: &str, value: &str) -> KeyValue {
    KeyValue {
        column: column.to_owned(),
        value: value.to_owned(),
    }
}

fn path(names: &[&str]) -> Vec<String> {
    names.iter().map(|n| n.to_string()).collect()
}

// Browse

#[tokio::test]
#[ignore = "needs Postgres, see the top of this file"]
async fn lists_tables_and_columns() {
    let db = Db::new("lists").await;

    let tables = db.backend.list_tables(CONNECTION).await.unwrap();
    let mut ours: Vec<&str> = tables
        .iter()
        .filter(|t| t.schema == db.schema)
        .map(|t| t.name.as_str())
        .collect();
    ours.sort_unstable();
    assert_eq!(
        ours,
        [
            "company",
            "datapoint",
            "entity",
            "log",
            "note",
            "office",
            "region",
            "staff"
        ]
    );

    let columns = db.backend.list_columns(CONNECTION).await.unwrap();
    let region: Vec<(&str, &str, bool)> = columns
        .iter()
        .filter(|c| c.schema == db.schema && c.table == "region")
        .map(|c| (c.name.as_str(), c.data_type.as_str(), c.is_primary_key))
        .collect();
    assert_eq!(
        region,
        [
            ("country", "text", true),
            ("code", "text", true),
            ("name", "text", false)
        ]
    );

    db.finish().await;
}

#[tokio::test]
#[ignore = "needs Postgres, see the top of this file"]
async fn browses_a_table_page_by_page() {
    let db = Db::new("pages").await;
    let sql = "SELECT * FROM {s}.datapoint ORDER BY id";

    let first = db.page(sql, 0, 2).await.unwrap();
    assert_eq!(names(&first), ["id", "entity_id", "value", "status"]);
    let types: Vec<&str> = first.columns.iter().map(|c| c.data_type.as_str()).collect();
    assert_eq!(
        types,
        [
            "integer",
            "integer",
            "numeric",
            &format!("{}.status", db.schema)
        ]
    );
    assert_eq!(
        first.rows,
        [
            row(&[Some("1"), Some("1"), Some("10.5"), Some("draft")]),
            row(&[Some("2"), Some("2"), Some("20"), Some("published")])
        ]
    );
    assert!(first.has_more);

    let last = db.page(sql, 4, 2).await.unwrap();
    assert_eq!(
        last.rows,
        [row(&[Some("5"), Some("1"), Some("99"), Some("published")])]
    );
    assert!(!last.has_more);

    // NULLs stay NULL rather than becoming text.
    let third = db.page(sql, 2, 2).await.unwrap();
    assert_eq!(third.rows[0][2], None);
    assert_eq!(third.rows[1][1], None);

    db.finish().await;
}

#[tokio::test]
#[ignore = "needs Postgres, see the top of this file"]
async fn keeps_the_querys_own_order_and_clamps_the_page_size() {
    let db = Db::new("order").await;

    let page = db
        .page("SELECT name FROM {s}.staff ORDER BY name DESC;", 0, 0)
        .await
        .unwrap();
    assert_eq!(page.rows, [row(&[Some("Linus")])]);
    assert!(page.has_more);

    let all = db
        .rows("SELECT name FROM {s}.staff ORDER BY name DESC")
        .await;
    assert_eq!(
        all,
        [
            row(&[Some("Linus")]),
            row(&[Some("Grace")]),
            row(&[Some("Ada")])
        ]
    );

    db.finish().await;
}

#[tokio::test]
#[ignore = "needs Postgres, see the top of this file"]
async fn tells_which_columns_can_be_edited() {
    let db = Db::new("origins").await;

    let page = db
        .page(
            "SELECT id, name, upper(name) AS shout FROM {s}.staff",
            0,
            10,
        )
        .await
        .unwrap();
    let origin = page.origins[1].as_ref().expect("name comes from staff");
    assert_eq!(
        (origin.schema.as_str(), origin.table.as_str()),
        (db.schema.as_str(), "staff")
    );
    assert_eq!(
        (origin.column.as_str(), origin.primary_key.clone()),
        ("name", path(&["id"]))
    );
    assert!(page.origins[2].is_none(), "a computed column has no origin");

    let region = db.page("SELECT name FROM {s}.region", 0, 10).await.unwrap();
    assert_eq!(
        region.origins[0].as_ref().unwrap().primary_key,
        path(&["country", "code"])
    );

    let log = db.page("SELECT * FROM {s}.log", 0, 10).await.unwrap();
    assert!(
        log.origins[0].is_none(),
        "a table without a primary key can't be edited"
    );

    db.finish().await;
}

#[tokio::test]
#[ignore = "needs Postgres, see the top of this file"]
async fn locates_errors_in_the_users_query() {
    let db = Db::new("errors").await;

    let error = db
        .page("\nSELECT id,\n  nmae FROM {s}.staff", 0, 10)
        .await
        .unwrap_err();
    assert!(
        matches!(error, AppError::Query(_, Some((3, 3)))),
        "{error:?}"
    );
    assert!(error.to_string().contains("nmae"), "{error}");

    db.finish().await;
}

#[tokio::test]
#[ignore = "needs Postgres, see the top of this file"]
async fn refuses_statements_that_change_data() {
    let db = Db::new("readonly").await;

    for sql in [
        "DELETE FROM {s}.log RETURNING *",
        "SELECT 1; DELETE FROM {s}.log",
        "UPDATE {s}.log SET message = 'x' RETURNING *",
    ] {
        assert!(
            db.page(sql, 0, 10).await.is_err(),
            "{sql} should be refused"
        );
    }
    assert_eq!(
        db.rows("SELECT * FROM {s}.log").await,
        [row(&[Some("hello")])]
    );

    db.finish().await;
}

// Edit

#[tokio::test]
#[ignore = "needs Postgres, see the top of this file"]
async fn updates_a_cell_by_its_primary_key() {
    let db = Db::new("update").await;
    let update = |column: &str, value: Option<&str>| CellUpdate {
        key: vec![key("id", "2")],
        column: column.to_owned(),
        value: value.map(str::to_owned),
    };

    // Values are parsed with the column's own type.
    let updated = db
        .backend
        .update_cell(
            CONNECTION,
            &db.schema,
            "datapoint",
            update("value", Some("1e2")),
        )
        .await
        .unwrap();
    assert_eq!(
        updated,
        row(&[Some("2"), Some("2"), Some("100"), Some("published")])
    );

    db.backend
        .update_cell(
            CONNECTION,
            &db.schema,
            "datapoint",
            update("entity_id", None),
        )
        .await
        .unwrap();
    assert_eq!(
        db.rows("SELECT * FROM {s}.datapoint WHERE id = 2").await,
        [row(&[Some("2"), None, Some("100"), Some("published")])]
    );

    for (column, value) in [
        ("value", "abc"),
        ("status", "archived"),
        ("entity_id", "42"),
    ] {
        let result = db
            .backend
            .update_cell(
                CONNECTION,
                &db.schema,
                "datapoint",
                update(column, Some(value)),
            )
            .await;
        assert!(
            matches!(result, Err(AppError::Postgres(_))),
            "{column} = {value}: {result:?}"
        );
    }

    let quoted = db
        .backend
        .update_cell(
            CONNECTION,
            &db.schema,
            "staff",
            CellUpdate {
                key: vec![key("id", "1")],
                column: "name".to_owned(),
                value: Some(r"O'Brien \ Robert'); DROP TABLE staff; --".to_owned()),
            },
        )
        .await
        .unwrap();
    assert_eq!(
        quoted[1].as_deref(),
        Some(r"O'Brien \ Robert'); DROP TABLE staff; --")
    );

    db.finish().await;
}

#[tokio::test]
#[ignore = "needs Postgres, see the top of this file"]
async fn updates_by_composite_key_and_refuses_rows_it_cant_find() {
    let db = Db::new("composite").await;

    let updated = db
        .backend
        .update_cell(
            CONNECTION,
            &db.schema,
            "region",
            CellUpdate {
                key: vec![key("code", "75"), key("country", "US")],
                column: "name".to_owned(),
                value: Some("Texas!".to_owned()),
            },
        )
        .await
        .unwrap();
    assert_eq!(updated, row(&[Some("US"), Some("75"), Some("Texas!")]));
    assert_eq!(
        db.rows("SELECT name FROM {s}.region WHERE code = '75' ORDER BY country")
            .await,
        [row(&[Some("Paris")]), row(&[Some("Texas!")])]
    );

    let missing = db
        .backend
        .update_cell(
            CONNECTION,
            &db.schema,
            "region",
            CellUpdate {
                key: vec![key("country", "DE"), key("code", "75")],
                column: "name".to_owned(),
                value: Some("x".to_owned()),
            },
        )
        .await;
    assert!(matches!(missing, Err(AppError::RowNotFound)), "{missing:?}");

    let partial = db
        .backend
        .update_cell(
            CONNECTION,
            &db.schema,
            "region",
            CellUpdate {
                key: vec![key("country", "FR")],
                column: "name".to_owned(),
                value: Some("x".to_owned()),
            },
        )
        .await;
    assert!(
        matches!(partial, Err(AppError::NoPrimaryKey)),
        "{partial:?}"
    );

    let no_key = db
        .backend
        .update_cell(
            CONNECTION,
            &db.schema,
            "log",
            CellUpdate {
                key: vec![],
                column: "message".to_owned(),
                value: Some("x".to_owned()),
            },
        )
        .await;
    assert!(matches!(no_key, Err(AppError::NoPrimaryKey)), "{no_key:?}");

    db.finish().await;
}

#[tokio::test]
#[ignore = "needs Postgres, see the top of this file"]
async fn updates_cells_of_several_tables_all_or_nothing() {
    let db = Db::new("bulk").await;
    let cells = |column: &str, table: &str, ids: &[&str]| ColumnCells {
        schema: db.schema.clone(),
        table: table.to_owned(),
        column: column.to_owned(),
        keys: ids.iter().map(|id| vec![key("id", id)]).collect(),
    };

    let updated = db
        .backend
        .update_cells(
            CONNECTION,
            vec![
                cells("name", "staff", &["1", "2", "99"]),
                cells("name", "entity", &["3"]),
            ],
            Some("same".to_owned()),
        )
        .await
        .unwrap();
    assert_eq!(updated, 3, "the missing row isn't counted");
    assert_eq!(
        db.rows("SELECT name FROM {s}.staff ORDER BY id").await,
        [
            row(&[Some("same")]),
            row(&[Some("same")]),
            row(&[Some("Linus")])
        ]
    );

    // The value fits staff.name but not datapoint.value, so staff isn't changed either.
    let failed = db
        .backend
        .update_cells(
            CONNECTION,
            vec![
                cells("name", "staff", &["3"]),
                cells("value", "datapoint", &["1"]),
            ],
            Some("not a number".to_owned()),
        )
        .await;
    assert!(failed.is_err());
    assert_eq!(
        db.rows("SELECT name FROM {s}.staff WHERE id = 3").await,
        [row(&[Some("Linus")])]
    );

    db.finish().await;
}

#[tokio::test]
#[ignore = "needs Postgres, see the top of this file"]
async fn inserts_rows_with_defaults() {
    let db = Db::new("insert").await;
    let value = |column: &str, value: Option<&str>| ColumnValue {
        column: column.to_owned(),
        value: value.map(str::to_owned),
    };

    let inserted = db
        .backend
        .insert_row(
            CONNECTION,
            &db.schema,
            "note",
            vec![value("body", Some("hello"))],
        )
        .await
        .unwrap();
    assert_eq!(inserted, row(&[Some("1"), Some("hello"), Some("new")]));

    let defaults = db
        .backend
        .insert_row(CONNECTION, &db.schema, "note", vec![])
        .await
        .unwrap();
    assert_eq!(defaults, row(&[Some("2"), None, Some("new")]));

    let explicit_null = db
        .backend
        .insert_row(CONNECTION, &db.schema, "note", vec![value("status", None)])
        .await;
    assert!(
        matches!(explicit_null, Err(AppError::Postgres(_))),
        "status is NOT NULL"
    );

    let unknown = db
        .backend
        .insert_row(
            CONNECTION,
            &db.schema,
            "note",
            vec![value("nope", Some("x"))],
        )
        .await;
    assert!(
        matches!(unknown, Err(AppError::UnknownColumn(_))),
        "{unknown:?}"
    );

    db.finish().await;
}

#[tokio::test]
#[ignore = "needs Postgres, see the top of this file"]
async fn deletes_rows_all_or_nothing() {
    let db = Db::new("delete").await;
    let ids = |ids: &[&str]| ids.iter().map(|id| vec![key("id", id)]).collect::<Vec<_>>();

    let deleted = db
        .backend
        .delete_rows(CONNECTION, &db.schema, "datapoint", ids(&["3", "4", "99"]))
        .await
        .unwrap();
    assert_eq!(deleted, 2);
    assert_eq!(
        db.rows("SELECT id FROM {s}.datapoint ORDER BY id").await,
        [row(&[Some("1")]), row(&[Some("2")]), row(&[Some("5")])]
    );

    let gone = db
        .backend
        .delete_rows(CONNECTION, &db.schema, "datapoint", ids(&["3"]))
        .await;
    assert!(matches!(gone, Err(AppError::RowNotFound)), "{gone:?}");

    // Company 1 is still referenced, so company 2 isn't deleted either.
    let referenced = db
        .backend
        .delete_rows(CONNECTION, &db.schema, "company", ids(&["2", "1"]))
        .await;
    assert!(
        matches!(referenced, Err(AppError::Postgres(_))),
        "{referenced:?}"
    );
    assert_eq!(
        db.rows("SELECT count(*) FROM {s}.company").await,
        [row(&[Some("2")])]
    );

    db.finish().await;
}

// Foreign key expansion

#[tokio::test]
#[ignore = "needs Postgres, see the top of this file"]
async fn offers_foreign_keys_whose_columns_are_all_in_the_result() {
    let db = Db::new("offers").await;
    let offered = |page: &TablePage| -> Vec<(String, Vec<String>, String, Vec<String>)> {
        page.foreign_keys
            .iter()
            .map(|fk| {
                (
                    fk.name.clone(),
                    fk.columns.clone(),
                    fk.referenced_table.clone(),
                    fk.referenced_columns.clone(),
                )
            })
            .collect()
    };

    let datapoints = db.page("SELECT * FROM {s}.datapoint", 0, 10).await.unwrap();
    assert_eq!(
        offered(&datapoints),
        [(
            "datapoint_entity_fkey".into(),
            path(&["entity_id"]),
            "entity".into(),
            path(&["id"])
        )]
    );
    assert_eq!(datapoints.foreign_keys[0].referenced_schema, db.schema);

    let renamed = db
        .page("SELECT entity_id AS owner FROM {s}.datapoint", 0, 10)
        .await
        .unwrap();
    assert_eq!(renamed.foreign_keys[0].columns, path(&["owner"]));

    let offices = db.page("SELECT * FROM {s}.office", 0, 10).await.unwrap();
    assert_eq!(
        offered(&offices),
        [(
            "office_region_fkey".into(),
            path(&["country", "code"]),
            "region".into(),
            path(&["country", "code"])
        )]
    );

    for sql in [
        // Half of a composite key.
        "SELECT id, country FROM {s}.office",
        // The key twice under the same name, which can't be told apart.
        "SELECT entity_id, entity_id FROM {s}.datapoint",
        // Computed from the key rather than read from it.
        "SELECT entity_id + 0 AS entity_id FROM {s}.datapoint",
    ] {
        let page = db.page(sql, 0, 10).await.unwrap();
        assert!(
            page.foreign_keys.is_empty(),
            "{sql}: {:?}",
            page.foreign_keys
        );
    }

    db.finish().await;
}

/// The SQL the grid writes when a foreign key is expanded, then the one its expansion offers.
#[tokio::test]
#[ignore = "needs Postgres, see the top of this file"]
async fn expands_foreign_keys_with_joins_in_the_query() {
    let db = Db::new("joins").await;

    let expanded = db
        .page(
            r#"SELECT datapoint.id, datapoint.entity_id,
                  entity.id AS "entity.id", entity.name AS "entity.name",
                  entity.company_id AS "entity.company_id",
                  company.id AS "company.id", company.name AS "company.name",
                  datapoint.value
               FROM {s}.datapoint
               LEFT JOIN {s}.entity AS entity ON entity.id = datapoint.entity_id
               LEFT JOIN {s}.company AS company ON company.id = entity.company_id
               ORDER BY datapoint.id"#,
            0,
            10,
        )
        .await
        .unwrap();

    let column = |name: &str| -> Vec<Option<&str>> {
        let i = names(&expanded).iter().position(|n| *n == name).unwrap();
        expanded.rows.iter().map(|r| r[i].as_deref()).collect()
    };
    assert_eq!(
        expanded.rows.len(),
        5,
        "a LEFT JOIN on a key never adds or drops rows"
    );
    assert_eq!(
        column("entity.name"),
        [
            Some("Alpha"),
            Some("Beta"),
            Some("Orphan"),
            None,
            Some("Alpha")
        ]
    );
    assert_eq!(
        column("company.name"),
        [Some("Acme"), Some("Globex"), None, None, Some("Acme")]
    );

    // Each joined table brings its own foreign keys, so expansions can go on from there.
    let mut offered: Vec<(&str, Vec<String>)> = expanded
        .foreign_keys
        .iter()
        .map(|fk| (fk.name.as_str(), fk.columns.clone()))
        .collect();
    offered.sort();
    assert_eq!(
        offered,
        [
            ("datapoint_entity_fkey", path(&["entity_id"])),
            ("entity_company_fkey", path(&["entity.company_id"])),
        ]
    );

    // Expanded columns can be edited in the table they come from.
    let i = names(&expanded)
        .iter()
        .position(|n| *n == "company.name")
        .unwrap();
    let origin = expanded.origins[i].as_ref().unwrap();
    assert_eq!(
        (origin.table.as_str(), origin.column.as_str()),
        ("company", "name")
    );
    db.backend
        .update_cell(
            CONNECTION,
            &origin.schema,
            &origin.table,
            CellUpdate {
                key: vec![key("id", expanded.rows[0][5].as_deref().unwrap())],
                column: origin.column.clone(),
                value: Some("Acme Corp".to_owned()),
            },
        )
        .await
        .unwrap();
    assert_eq!(
        db.rows("SELECT name FROM {s}.company WHERE id = 1").await,
        [row(&[Some("Acme Corp")])]
    );

    db.finish().await;
}

#[tokio::test]
#[ignore = "needs Postgres, see the top of this file"]
async fn expands_a_table_joined_to_itself() {
    let db = Db::new("selfjoin").await;

    let page = db
        .page(
            r#"SELECT staff.id, staff.name, staff.manager_id,
                  manager.id AS "manager.id", manager.name AS "manager.name",
                  manager.manager_id AS "manager.manager_id"
               FROM {s}.staff
               LEFT JOIN {s}.staff AS manager ON manager.id = staff.manager_id
               ORDER BY staff.id"#,
            0,
            10,
        )
        .await
        .unwrap();
    let managers: Vec<Option<&str>> = page.rows.iter().map(|r| r[4].as_deref()).collect();
    assert_eq!(managers, [None, Some("Ada"), Some("Grace")]);

    // The same constraint is offered once, from the first occurrence of the table.
    assert_eq!(page.foreign_keys.len(), 1);
    assert_eq!(page.foreign_keys[0].columns, path(&["manager_id"]));

    db.finish().await;
}

/// Views saved before views were SQL kept their expansions as foreign key paths.
#[tokio::test]
#[ignore = "needs Postgres, see the top of this file"]
async fn turns_saved_expansions_into_sql_that_runs() {
    let db = Db::new("layout").await;
    let fk_path = path(&["datapoint_entity_fkey", "entity_company_fkey"]);
    let layout = SavedLayout {
        filters: vec![Filter {
            column: "name".to_owned(),
            path: fk_path.clone(),
            operator: FilterOperator::Equals,
            value: "Acme".to_owned(),
        }],
        sort: Some(Sort {
            column: "value".to_owned(),
            path: vec![],
            descending: true,
        }),
        expand: vec![path(&["datapoint_entity_fkey"]), fk_path],
        hidden: vec![ColumnRef {
            column: "entity_id".to_owned(),
            path: vec![],
        }],
        order: vec![],
    };

    let sql = db
        .backend
        .saved_layout_sql(CONNECTION, &db.schema, "datapoint", layout)
        .await
        .unwrap();
    let page = db.page(&sql, 0, 10).await.unwrap();
    assert_eq!(
        names(&page),
        [
            "id",
            "entity.id",
            "entity.name",
            "entity.company_id",
            "company.id",
            "company.name",
            "value",
            "status"
        ]
    );
    let rows: Vec<(Option<&str>, Option<&str>)> = page
        .rows
        .iter()
        .map(|r| (r[0].as_deref(), r[5].as_deref()))
        .collect();
    assert_eq!(rows, [(Some("5"), Some("Acme")), (Some("1"), Some("Acme"))]);

    db.finish().await;
}

#[tokio::test]
#[ignore = "needs Postgres, see the top of this file"]
async fn turns_saved_composite_expansions_into_sql_that_runs() {
    let db = Db::new("layoutcomposite").await;
    let layout = SavedLayout {
        filters: vec![],
        sort: None,
        expand: vec![path(&["office_region_fkey"])],
        hidden: vec![],
        order: vec![
            ColumnRef {
                column: "name".to_owned(),
                path: path(&["office_region_fkey"]),
            },
            ColumnRef {
                column: "id".to_owned(),
                path: vec![],
            },
        ],
    };

    let sql = db
        .backend
        .saved_layout_sql(CONNECTION, &db.schema, "office", layout)
        .await
        .unwrap();
    let page = db.page(&sql, 0, 10).await.unwrap();
    assert_eq!(
        names(&page),
        [
            "region.name",
            "id",
            "country",
            "code",
            "region.country",
            "region.code"
        ]
    );
    let regions: Vec<Option<&str>> = page.rows.iter().map(|r| r[0].as_deref()).collect();
    assert_eq!(
        regions,
        [Some("Paris"), Some("Texas"), None],
        "both key columns are matched"
    );

    let unknown = db
        .backend
        .saved_layout_sql(
            CONNECTION,
            &db.schema,
            "office",
            SavedLayout {
                filters: vec![],
                sort: None,
                expand: vec![path(&["dropped_fkey"])],
                hidden: vec![],
                order: vec![],
            },
        )
        .await;
    assert!(
        matches!(unknown, Err(AppError::UnknownForeignKey(_))),
        "{unknown:?}"
    );

    db.finish().await;
}

// SQL sandbox

#[tokio::test]
#[ignore = "needs Postgres, see the top of this file"]
async fn runs_any_sql_in_the_sandbox() {
    let db = Db::new("sandbox").await;

    let results = db.run_sql("
        CREATE TABLE {s}.scratch (id int, label text);
        INSERT INTO {s}.scratch VALUES (1, 'one'), (2, NULL);
        SELECT id, label, id FROM {s}.scratch ORDER BY id;
        UPDATE {s}.scratch SET label = 'two' WHERE id = 2;
        SELECT * FROM {s}.scratch WHERE false;
    ")
    .await
    .unwrap()
    .results;
    let columns = |names: &[&str]| Some(names.iter().map(|n| n.to_string()).collect::<Vec<_>>());
    assert_eq!(
        results,
        [
            StatementResult { columns: None, rows: vec![], row_count: 0 },
            StatementResult { columns: None, rows: vec![], row_count: 2 },
            StatementResult {
                columns: columns(&["id", "label", "id"]),
                rows: vec![row(&[Some("1"), Some("one"), Some("1")]), row(&[Some("2"), None, Some("2")])],
                row_count: 2,
            },
            StatementResult { columns: None, rows: vec![], row_count: 1 },
            StatementResult { columns: columns(&["id", "label"]), rows: vec![], row_count: 0 },
        ]
    );

    let big = db.run_sql("SELECT generate_series(1, 5000) AS n;").await.unwrap().results;
    assert_eq!(big[0].rows.len(), MAX_SANDBOX_ROWS, "keeps the first rows only");
    assert_eq!(big[0].row_count, 5000, "but counts them all");

    let failed = db.run_sql("INSERT INTO {s}.log VALUES ('kept?');\n  SELECT nope FROM {s}.log").await;
    let Err(error) = failed else { panic!("{failed:?}") };
    assert!(error.to_string().contains("(line 2, column 10)"), "{error}");
    assert_eq!(
        db.rows("SELECT count(*) FROM {s}.log").await,
        [row(&[Some("1")])],
        "statements of a failed run are rolled back together"
    );

    db.finish().await;
}
