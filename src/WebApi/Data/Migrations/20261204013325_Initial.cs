using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace YamStudio.Theseus.WebApi.Data.Migrations
{
    /// <inheritdoc />
    public partial class Initial : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "AppliedOp",
                columns: table => new
                {
                    OpId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    DeviceId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    AppliedAt = table.Column<DateTime>(type: "datetime2(3)", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_AppliedOp", x => x.OpId);
                });

            migrationBuilder.CreateTable(
                name: "ImportMap",
                columns: table => new
                {
                    Kind = table.Column<string>(type: "nvarchar(20)", maxLength: 20, nullable: false),
                    SourceId = table.Column<string>(type: "nvarchar(200)", maxLength: 200, nullable: false),
                    EntityId = table.Column<Guid>(type: "uniqueidentifier", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_ImportMap", x => new { x.Kind, x.SourceId });
                });

            migrationBuilder.CreateTable(
                name: "Meta",
                columns: table => new
                {
                    Id = table.Column<int>(type: "int", nullable: false),
                    Seq = table.Column<long>(type: "bigint", nullable: false),
                    SchemaVersion = table.Column<int>(type: "int", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_Meta", x => x.Id);
                    table.CheckConstraint("CK_Meta_SingleRow", "[Id] = 1");
                });

            migrationBuilder.CreateTable(
                name: "TaskList",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    Name = table.Column<string>(type: "nvarchar(200)", maxLength: 200, nullable: false),
                    CreatedAt = table.Column<DateTime>(type: "datetime2(3)", nullable: false),
                    UpdatedAt = table.Column<DateTime>(type: "datetime2(3)", nullable: false),
                    DeletedAt = table.Column<DateTime>(type: "datetime2(3)", nullable: true),
                    Seq = table.Column<long>(type: "bigint", nullable: false),
                    Clocks = table.Column<string>(type: "nvarchar(max)", nullable: false, defaultValue: "{}")
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_TaskList", x => x.Id);
                    table.CheckConstraint("CK_TaskList_ClocksJson", "ISJSON([Clocks]) = 1");
                });

            migrationBuilder.CreateTable(
                name: "TaskItem",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    ListId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    Title = table.Column<string>(type: "nvarchar(500)", maxLength: 500, nullable: false),
                    Notes = table.Column<string>(type: "nvarchar(max)", nullable: true),
                    DueDate = table.Column<DateOnly>(type: "date", nullable: true),
                    Starred = table.Column<bool>(type: "bit", nullable: false),
                    CompletedAt = table.Column<DateTime>(type: "datetime2(3)", nullable: true),
                    CreatedAt = table.Column<DateTime>(type: "datetime2(3)", nullable: false),
                    UpdatedAt = table.Column<DateTime>(type: "datetime2(3)", nullable: false),
                    DeletedAt = table.Column<DateTime>(type: "datetime2(3)", nullable: true),
                    Seq = table.Column<long>(type: "bigint", nullable: false),
                    Clocks = table.Column<string>(type: "nvarchar(max)", nullable: false, defaultValue: "{}")
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_TaskItem", x => x.Id);
                    table.CheckConstraint("CK_TaskItem_ClocksJson", "ISJSON([Clocks]) = 1");
                    table.ForeignKey(
                        name: "FK_TaskItem_TaskList_ListId",
                        column: x => x.ListId,
                        principalTable: "TaskList",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.InsertData(
                table: "Meta",
                columns: new[] { "Id", "SchemaVersion", "Seq" },
                values: new object[] { 1, 1, 0L });

            migrationBuilder.CreateIndex(
                name: "IX_ImportMap_EntityId",
                table: "ImportMap",
                column: "EntityId");

            migrationBuilder.CreateIndex(
                name: "IX_TaskItem_ListId_CompletedAt",
                table: "TaskItem",
                columns: new[] { "ListId", "CompletedAt" });

            migrationBuilder.CreateIndex(
                name: "IX_TaskItem_Seq",
                table: "TaskItem",
                column: "Seq",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_TaskList_Seq",
                table: "TaskList",
                column: "Seq",
                unique: true);

            // Seq cursors rely on each read being one consistent snapshot of committed rows (docs/sync.md).
            // Azure SQL has this on by default; make it part of the schema so no environment can differ. Only alter
            // when it is off: ALTER DATABASE needs rights beyond db_ddladmin, which the production migration identity
            // deliberately lacks (docs/identities.md), so on Azure SQL this must be a no-op.
            migrationBuilder.Sql(
                "IF EXISTS (SELECT 1 FROM sys.databases WHERE name = DB_NAME() AND is_read_committed_snapshot_on = 0) ALTER DATABASE CURRENT SET READ_COMMITTED_SNAPSHOT ON",
                suppressTransaction: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "AppliedOp");

            migrationBuilder.DropTable(
                name: "ImportMap");

            migrationBuilder.DropTable(
                name: "Meta");

            migrationBuilder.DropTable(
                name: "TaskItem");

            migrationBuilder.DropTable(
                name: "TaskList");
        }
    }
}
