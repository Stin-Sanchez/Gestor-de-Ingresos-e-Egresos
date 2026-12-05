namespace GestorIngresosEgresos.Api.Modelo;

// Paginacion de servidor para todos los listados: ?pagina=N&tam=M. Sin "pagina" los
// endpoints devuelven la lista completa como antes, porque los <select> de la web y
// n8n necesitan el catalogo entero.
public record PedidoPagina(int Numero, int Tamano)
{
    public const int TamanoPorDefecto = 10;
    public const int TamanoMaximo = 100; // tope: un ?tam=1000000 no debe traerse la tabla entera

    public static PedidoPagina? De(int? pagina, int? tam) =>
        pagina is null ? null : new(Math.Max(1, pagina.Value), Math.Clamp(tam ?? TamanoPorDefecto, 1, TamanoMaximo));
}

public record Pagina<T>(IReadOnlyList<T> Items, int Total, int Numero, int Tamano)
{
    public int Paginas => PaginasPara(Total, Tamano);

    public Pagina<R> Map<R>(Func<T, R> f) => new(Items.Select(f).ToList(), Total, Numero, Tamano);

    public static int PaginasPara(int total, int tamano) => Math.Max(1, (total + tamano - 1) / tamano);

    // Pedir la pagina 5 cuando solo quedan 4 (p. ej. tras borrar el ultimo de la ultima)
    // devuelve la 4 en vez de una pagina vacia.
    public static int Ajustar(int numero, int tamano, int total) => Math.Min(numero, PaginasPara(total, tamano));
}

public static class PaginaCheck
{
    public static bool SelfCheck()
    {
        bool ok = true;
        void Check(bool cond, string msg)
        {
            if (!cond) { Console.WriteLine("FALLO: " + msg); ok = false; }
        }

        Check(Pagina<int>.PaginasPara(0, 10) == 1, "sin filas hay una pagina (vacia)");
        Check(Pagina<int>.PaginasPara(10, 10) == 1, "10 filas de 10 es una pagina");
        Check(Pagina<int>.PaginasPara(11, 10) == 2, "11 filas de 10 son dos paginas");
        Check(Pagina<int>.Ajustar(5, 10, 40) == 4, "pagina fuera de rango cae en la ultima");
        Check(Pagina<int>.Ajustar(2, 10, 40) == 2, "pagina valida no se toca");
        Check(PedidoPagina.De(null, 20) is null, "sin pagina no se pagina");
        Check(PedidoPagina.De(0, 5) == new PedidoPagina(1, 5), "pagina menor a 1 es la 1");
        Check(PedidoPagina.De(1, 100000)!.Tamano == PedidoPagina.TamanoMaximo, "tam se topa");
        Check(PedidoPagina.De(1, null)!.Tamano == PedidoPagina.TamanoPorDefecto, "tam por defecto");
        return ok;
    }
}
