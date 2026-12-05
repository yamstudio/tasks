using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace YamStudio.Theseus.WebApi.Data.Migrations;

/// <inheritdoc />
public partial class AddRank : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<string>(
            name: "Rank",
            table: "TaskList",
            type: "nvarchar(64)",
            maxLength: 64,
            nullable: true);

        migrationBuilder.AddColumn<string>(
            name: "Rank",
            table: "Folder",
            type: "nvarchar(64)",
            maxLength: 64,
            nullable: true);

        migrationBuilder.UpdateData(
            table: "Meta",
            keyColumn: "Id",
            keyValue: 1,
            column: "SchemaVersion",
            value: 3);
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropColumn(
            name: "Rank",
            table: "TaskList");

        migrationBuilder.DropColumn(
            name: "Rank",
            table: "Folder");

        migrationBuilder.UpdateData(
            table: "Meta",
            keyColumn: "Id",
            keyValue: 1,
            column: "SchemaVersion",
            value: 2);
    }
}
