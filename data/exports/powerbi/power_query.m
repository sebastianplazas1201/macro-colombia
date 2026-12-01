// Power Query (M) - pegar en Editor Avanzado. Cambiar la ruta de la carpeta.
let
    Carpeta = "C:\\MacroColombia\\powerbi\\",
    Leer = (archivo as text) as table =>
        let
            Src = Csv.Document(File.Contents(Carpeta & archivo), [Delimiter=",", Encoding=65001, QuoteStyle=QuoteStyle.Csv]),
            Hdr = Table.PromoteHeaders(Src, [PromoteAllScalars=true])
        in Hdr,
    fact_observation = Table.TransformColumnTypes(Leer("fact_observation.csv"),
        {{"period", type date}, {"date_key", Int64.Type}, {"value", type number}})
in
    fact_observation
