using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace YamStudio.Theseus.WebApi.Data.Migrations
{
    /// <inheritdoc />
    public partial class ServerClock : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "ServerClock",
                table: "Meta",
                type: "nvarchar(64)",
                maxLength: 64,
                nullable: false,
                defaultValue: "");

            migrationBuilder.UpdateData(
                table: "Meta",
                keyColumn: "Id",
                keyValue: 1,
                column: "ServerClock",
                value: "");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "ServerClock",
                table: "Meta");
        }
    }
}
