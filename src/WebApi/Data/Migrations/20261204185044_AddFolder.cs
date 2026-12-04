using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace YamStudio.Theseus.WebApi.Data.Migrations;

/// <inheritdoc />
public partial class AddFolder : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<Guid>(
            name: "FolderId",
            table: "TaskList",
            type: "uniqueidentifier",
            nullable: true);

        migrationBuilder.CreateTable(
            name: "Folder",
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
                table.PrimaryKey("PK_Folder", x => x.Id);
                table.CheckConstraint("CK_Folder_ClocksJson", "ISJSON([Clocks]) = 1");
            });

        migrationBuilder.UpdateData(
            table: "Meta",
            keyColumn: "Id",
            keyValue: 1,
            column: "SchemaVersion",
            value: 2);

        migrationBuilder.CreateIndex(
            name: "IX_TaskList_FolderId",
            table: "TaskList",
            column: "FolderId");

        migrationBuilder.CreateIndex(
            name: "IX_Folder_Seq",
            table: "Folder",
            column: "Seq",
            unique: true);

        migrationBuilder.AddForeignKey(
            name: "FK_TaskList_Folder_FolderId",
            table: "TaskList",
            column: "FolderId",
            principalTable: "Folder",
            principalColumn: "Id",
            onDelete: ReferentialAction.Restrict);
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropForeignKey(
            name: "FK_TaskList_Folder_FolderId",
            table: "TaskList");

        migrationBuilder.DropTable(
            name: "Folder");

        migrationBuilder.DropIndex(
            name: "IX_TaskList_FolderId",
            table: "TaskList");

        migrationBuilder.DropColumn(
            name: "FolderId",
            table: "TaskList");

        migrationBuilder.UpdateData(
            table: "Meta",
            keyColumn: "Id",
            keyValue: 1,
            column: "SchemaVersion",
            value: 1);
    }
}
