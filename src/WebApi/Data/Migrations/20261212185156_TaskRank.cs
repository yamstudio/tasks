using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace YamStudio.Theseus.WebApi.Data.Migrations;

/// <inheritdoc />
public partial class _20261212185156_TaskRank : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<string>(
            name: "Rank",
            table: "TaskItem",
            type: "character varying(64)",
            maxLength: 64,
            nullable: true,
            collation: "C");

        migrationBuilder.UpdateData(
            table: "Meta",
            keyColumn: "Id",
            keyValue: 1,
            column: "SchemaVersion",
            value: 4);
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropColumn(
            name: "Rank",
            table: "TaskItem");

        migrationBuilder.UpdateData(
            table: "Meta",
            keyColumn: "Id",
            keyValue: 1,
            column: "SchemaVersion",
            value: 3);
    }
}
