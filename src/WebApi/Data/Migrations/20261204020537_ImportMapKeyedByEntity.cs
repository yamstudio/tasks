using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace YamStudio.Theseus.WebApi.Data.Migrations
{
    /// <inheritdoc />
    public partial class ImportMapKeyedByEntity : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropPrimaryKey(
                name: "PK_ImportMap",
                table: "ImportMap");

            migrationBuilder.DropIndex(
                name: "IX_ImportMap_EntityId",
                table: "ImportMap");

            migrationBuilder.AlterColumn<string>(
                name: "SourceId",
                table: "ImportMap",
                type: "nvarchar(200)",
                maxLength: 200,
                nullable: false,
                collation: "Latin1_General_100_BIN2",
                oldClrType: typeof(string),
                oldType: "nvarchar(200)",
                oldMaxLength: 200);

            migrationBuilder.AddPrimaryKey(
                name: "PK_ImportMap",
                table: "ImportMap",
                column: "EntityId");

            migrationBuilder.CreateIndex(
                name: "IX_ImportMap_Kind_SourceId",
                table: "ImportMap",
                columns: new[] { "Kind", "SourceId" },
                unique: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropPrimaryKey(
                name: "PK_ImportMap",
                table: "ImportMap");

            migrationBuilder.DropIndex(
                name: "IX_ImportMap_Kind_SourceId",
                table: "ImportMap");

            migrationBuilder.AlterColumn<string>(
                name: "SourceId",
                table: "ImportMap",
                type: "nvarchar(200)",
                maxLength: 200,
                nullable: false,
                oldClrType: typeof(string),
                oldType: "nvarchar(200)",
                oldMaxLength: 200,
                oldCollation: "Latin1_General_100_BIN2");

            migrationBuilder.AddPrimaryKey(
                name: "PK_ImportMap",
                table: "ImportMap",
                columns: new[] { "Kind", "SourceId" });

            migrationBuilder.CreateIndex(
                name: "IX_ImportMap_EntityId",
                table: "ImportMap",
                column: "EntityId");
        }
    }
}
