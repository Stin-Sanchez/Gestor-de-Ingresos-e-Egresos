using MySql.Data.MySqlClient;

namespace GestorIngresosEgresos.Api.Data;

// Cada llamada HTTP abre su propia conexion para evitar colisiones entre requests concurrentes.
public class Db(IConfiguration config)
{
    private readonly string _connectionString =
        config.GetConnectionString("Default")
        ?? throw new InvalidOperationException("Falta ConnectionStrings:Default en la configuracion.");

    public MySqlConnection Open()
    {
        var conn = new MySqlConnection(_connectionString);
        conn.Open();
        return conn;
    }
}
