using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace YamStudio.Theseus.WebApi.Data.Migrations;

/// <inheritdoc />
public partial class _20261205230242_Initial : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.CreateTable(
            name: "AppliedOp",
            columns: table => new
            {
                OpId = table.Column<Guid>(type: "uuid", nullable: false),
                DeviceId = table.Column<Guid>(type: "uuid", nullable: false),
                AppliedAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_AppliedOp", x => x.OpId);
            });

        migrationBuilder.CreateTable(
            name: "Folder",
            columns: table => new
            {
                Id = table.Column<Guid>(type: "uuid", nullable: false),
                Name = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: false),
                Rank = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: true),
                CreatedAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                UpdatedAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                DeletedAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                Seq = table.Column<long>(type: "bigint", nullable: false),
                Clocks = table.Column<string>(type: "text", nullable: false, defaultValue: "{}")
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_Folder", x => x.Id);
                table.CheckConstraint("CK_Folder_ClocksJson", "\"Clocks\"::jsonb IS NOT NULL");
            });

        migrationBuilder.CreateTable(
            name: "ImportMap",
            columns: table => new
            {
                EntityId = table.Column<Guid>(type: "uuid", nullable: false),
                Kind = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false),
                SourceId = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: false, collation: "C")
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_ImportMap", x => x.EntityId);
            });

        migrationBuilder.CreateTable(
            name: "Meta",
            columns: table => new
            {
                Id = table.Column<int>(type: "integer", nullable: false),
                Seq = table.Column<long>(type: "bigint", nullable: false),
                SchemaVersion = table.Column<int>(type: "integer", nullable: false),
                ServerClock = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false, defaultValue: "")
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_Meta", x => x.Id);
                table.CheckConstraint("CK_Meta_SingleRow", "\"Id\" = 1");
            });

        migrationBuilder.CreateTable(
            name: "TaskList",
            columns: table => new
            {
                Id = table.Column<Guid>(type: "uuid", nullable: false),
                Name = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: false),
                FolderId = table.Column<Guid>(type: "uuid", nullable: true),
                Rank = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: true),
                CreatedAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                UpdatedAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                DeletedAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                Seq = table.Column<long>(type: "bigint", nullable: false),
                Clocks = table.Column<string>(type: "text", nullable: false, defaultValue: "{}")
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_TaskList", x => x.Id);
                table.CheckConstraint("CK_TaskList_ClocksJson", "\"Clocks\"::jsonb IS NOT NULL");
                table.ForeignKey(
                    name: "FK_TaskList_Folder_FolderId",
                    column: x => x.FolderId,
                    principalTable: "Folder",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Restrict);
            });

        migrationBuilder.CreateTable(
            name: "TaskItem",
            columns: table => new
            {
                Id = table.Column<Guid>(type: "uuid", nullable: false),
                ListId = table.Column<Guid>(type: "uuid", nullable: false),
                Title = table.Column<string>(type: "character varying(500)", maxLength: 500, nullable: false),
                Notes = table.Column<string>(type: "text", nullable: true),
                DueDate = table.Column<DateOnly>(type: "date", nullable: true),
                Starred = table.Column<bool>(type: "boolean", nullable: false),
                CompletedAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                CreatedAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                UpdatedAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                DeletedAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                Seq = table.Column<long>(type: "bigint", nullable: false),
                Clocks = table.Column<string>(type: "text", nullable: false, defaultValue: "{}")
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_TaskItem", x => x.Id);
                table.CheckConstraint("CK_TaskItem_ClocksJson", "\"Clocks\"::jsonb IS NOT NULL");
                table.ForeignKey(
                    name: "FK_TaskItem_TaskList_ListId",
                    column: x => x.ListId,
                    principalTable: "TaskList",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Restrict);
            });

        migrationBuilder.CreateTable(
            name: "Step",
            columns: table => new
            {
                Id = table.Column<Guid>(type: "uuid", nullable: false),
                TaskId = table.Column<Guid>(type: "uuid", nullable: false),
                Title = table.Column<string>(type: "character varying(500)", maxLength: 500, nullable: false),
                CompletedAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                CreatedAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                UpdatedAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                DeletedAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                Seq = table.Column<long>(type: "bigint", nullable: false),
                Clocks = table.Column<string>(type: "text", nullable: false, defaultValue: "{}")
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_Step", x => x.Id);
                table.CheckConstraint("CK_TaskStep_ClocksJson", "\"Clocks\"::jsonb IS NOT NULL");
                table.ForeignKey(
                    name: "FK_Step_TaskItem_TaskId",
                    column: x => x.TaskId,
                    principalTable: "TaskItem",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Restrict);
            });

        migrationBuilder.InsertData(
            table: "Meta",
            columns: new[] { "Id", "SchemaVersion", "Seq", "ServerClock" },
            values: new object[] { 1, 3, 0L, "" });

        migrationBuilder.CreateIndex(
            name: "IX_Folder_Seq",
            table: "Folder",
            column: "Seq",
            unique: true);

        migrationBuilder.CreateIndex(
            name: "IX_ImportMap_Kind_SourceId",
            table: "ImportMap",
            columns: new[] { "Kind", "SourceId" },
            unique: true);

        migrationBuilder.CreateIndex(
            name: "IX_Step_Seq",
            table: "Step",
            column: "Seq",
            unique: true);

        migrationBuilder.CreateIndex(
            name: "IX_Step_TaskId",
            table: "Step",
            column: "TaskId");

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
            name: "IX_TaskList_FolderId",
            table: "TaskList",
            column: "FolderId");

        migrationBuilder.CreateIndex(
            name: "IX_TaskList_Seq",
            table: "TaskList",
            column: "Seq",
            unique: true);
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
            name: "Step");

        migrationBuilder.DropTable(
            name: "TaskItem");

        migrationBuilder.DropTable(
            name: "TaskList");

        migrationBuilder.DropTable(
            name: "Folder");
    }
}
