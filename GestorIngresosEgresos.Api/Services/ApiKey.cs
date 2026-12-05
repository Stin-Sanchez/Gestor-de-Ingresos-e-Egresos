using System.Security.Cryptography;
using System.Text;

namespace GestorIngresosEgresos.Api.Services;

// Acceso de maquina (n8n) sin cookie ni 2FA: una llave fija, de un solo usuario, por
// cabecera X-Api-Key. No es CSRF-able porque el navegador nunca la manda solo.
// ponytail: una llave para un usuario desde variables de entorno; pasar a llaves por
// usuario en la base cuando otra cuenta quiera su propio bot.
public static class ApiKey
{
    public const string Cabecera = "X-Api-Key";
    public const int LargoMinimo = 32;

    // Con la llave no se toca la cuenta: ni contraseña, ni 2FA, ni sesiones.
    private static readonly string[] RutasVetadas = ["/api/perfil", "/api/auth"];

    public static bool Habilitada(string? esperada) => esperada is { Length: >= LargoMinimo };

    public static bool Autoriza(string? recibida, string? esperada, string ruta)
    {
        if (!Habilitada(esperada) || string.IsNullOrEmpty(recibida)) return false;
        if (RutasVetadas.Any(r => ruta.StartsWith(r, StringComparison.OrdinalIgnoreCase))) return false;
        // Tiempo constante: comparar caracter a caracter filtraria la llave por latencia.
        return CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(recibida), Encoding.UTF8.GetBytes(esperada!));
    }

    public static bool SelfCheck()
    {
        bool ok = true;
        void Check(bool cond, string msg)
        {
            if (!cond) { Console.WriteLine("FALLO: " + msg); ok = false; }
        }

        var llave = new string('k', 40);
        Check(Autoriza(llave, llave, "/api/periodos/actual"), "llave correcta pasa");
        Check(!Autoriza(llave + "x", llave, "/api/periodos/actual"), "llave distinta no pasa");
        Check(!Autoriza(null, llave, "/api/periodos/actual"), "sin llave no pasa");
        Check(!Autoriza(llave, llave, "/api/perfil/password"), "la llave no toca el perfil");
        Check(!Autoriza(llave, llave, "/API/Auth/me"), "la ruta vetada no se esquiva con mayusculas");
        Check(!Autoriza("corta", "corta", "/api/periodos"), "una llave corta deja la funcion apagada");
        Check(!Autoriza("", "", "/api/periodos"), "sin configurar no pasa nadie");
        return ok;
    }
}
