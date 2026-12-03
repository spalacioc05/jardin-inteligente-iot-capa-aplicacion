"""«Mi planta»: catálogo botánico y planta asociada al dispositivo (espejo local de la migración 11 de Supabase).

Revisión ADITIVA: no modifica ninguna tabla de las revisiones anteriores. El DDL y las semillas están congelados aquí
(no dependen de `app.*`). Agrega:
  · cinco catálogos: grupo de planta, nivel de dificultad, fuente de datos botánicos, licencia de imagen y estado de
    identificación, más la acción de auditoría `plant.assign`.
  · `tbl_especie_planta` (identidad de cada especie del catálogo curado), `tbl_imagen_especie` (atribución de la imagen)
    y `tbl_especie_fuente` (procedencia de los datos). Los textos viven en `app/domain/plants_catalog.json`.
  · `tbl_planta_dispositivo`: asociación HISTÓRICA planta ↔ dispositivo, de sólo inserción; el único cambio permitido es
    cerrar la vigencia (trigger `trg_planta_dispositivo_inmutable`). A lo sumo una planta vigente por dispositivo.
"""

from __future__ import annotations

from alembic import op

revision = "0004"
down_revision = "0003"
branch_labels = None
depends_on = None

TABLES_DDL = [
    """CREATE TABLE tbl_grupo_planta (
	id_grupo_planta SMALLINT NOT NULL, 
	cod_grupo_planta VARCHAR(40) NOT NULL, 
	desc_grupo_planta VARCHAR(200) NOT NULL, 
	es_activo BOOLEAN DEFAULT 1 NOT NULL, 
	PRIMARY KEY (id_grupo_planta), 
	CONSTRAINT uq_grupo_planta_cod UNIQUE (cod_grupo_planta)
)""",
    """CREATE TABLE tbl_nivel_dificultad (
	id_nivel_dificultad SMALLINT NOT NULL, 
	cod_nivel_dificultad VARCHAR(40) NOT NULL, 
	desc_nivel_dificultad VARCHAR(200) NOT NULL, 
	es_activo BOOLEAN DEFAULT 1 NOT NULL, 
	PRIMARY KEY (id_nivel_dificultad), 
	CONSTRAINT uq_nivel_dificultad_cod UNIQUE (cod_nivel_dificultad)
)""",
    """CREATE TABLE tbl_fuente_datos_botanicos (
	id_fuente_datos_botanicos SMALLINT NOT NULL, 
	cod_fuente_datos_botanicos VARCHAR(40) NOT NULL, 
	desc_fuente_datos_botanicos VARCHAR(200) NOT NULL, 
	es_activo BOOLEAN DEFAULT 1 NOT NULL, 
	PRIMARY KEY (id_fuente_datos_botanicos), 
	CONSTRAINT uq_fuente_datos_botanicos_cod UNIQUE (cod_fuente_datos_botanicos)
)""",
    """CREATE TABLE tbl_licencia_imagen (
	id_licencia_imagen SMALLINT NOT NULL, 
	cod_licencia_imagen VARCHAR(40) NOT NULL, 
	desc_licencia_imagen VARCHAR(200) NOT NULL, 
	es_activo BOOLEAN DEFAULT 1 NOT NULL, 
	PRIMARY KEY (id_licencia_imagen), 
	CONSTRAINT uq_licencia_imagen_cod UNIQUE (cod_licencia_imagen)
)""",
    """CREATE TABLE tbl_estado_identificacion (
	id_estado_identificacion SMALLINT NOT NULL, 
	cod_estado_identificacion VARCHAR(40) NOT NULL, 
	desc_estado_identificacion VARCHAR(200) NOT NULL, 
	es_activo BOOLEAN DEFAULT 1 NOT NULL, 
	PRIMARY KEY (id_estado_identificacion), 
	CONSTRAINT uq_estado_identificacion_cod UNIQUE (cod_estado_identificacion)
)""",
    """CREATE TABLE tbl_especie_planta (
	id_especie_planta SMALLINT NOT NULL, 
	cod_especie_planta VARCHAR(60) NOT NULL, 
	desc_nombre_cientifico VARCHAR(120) NOT NULL, 
	desc_familia VARCHAR(80), 
	id_grupo_planta SMALLINT NOT NULL, 
	id_nivel_dificultad SMALLINT NOT NULL, 
	num_gbif_id INTEGER, 
	desc_estado_gbif VARCHAR(20), 
	desc_version_catalogo VARCHAR(20) NOT NULL, 
	es_activo BOOLEAN DEFAULT 1 NOT NULL, 
	PRIMARY KEY (id_especie_planta), 
	CONSTRAINT uq_especie_planta_cod UNIQUE (cod_especie_planta), 
	CONSTRAINT chk_especie_planta_cod CHECK (cod_especie_planta <> '' AND cod_especie_planta = trim(cod_especie_planta)), 
	CONSTRAINT fk_especie_planta_grupo FOREIGN KEY(id_grupo_planta) REFERENCES tbl_grupo_planta (id_grupo_planta), 
	CONSTRAINT fk_especie_planta_dificultad FOREIGN KEY(id_nivel_dificultad) REFERENCES tbl_nivel_dificultad (id_nivel_dificultad)
)""",
    """CREATE TABLE tbl_imagen_especie (
	id_imagen_especie INTEGER NOT NULL, 
	id_especie_planta SMALLINT NOT NULL, 
	desc_archivo VARCHAR(120) NOT NULL, 
	desc_miniatura VARCHAR(120), 
	num_ancho SMALLINT, 
	num_alto SMALLINT, 
	desc_titulo VARCHAR(300) NOT NULL, 
	desc_autor VARCHAR(300) NOT NULL, 
	id_licencia_imagen SMALLINT NOT NULL, 
	desc_licencia_nombre VARCHAR(60) NOT NULL, 
	desc_licencia_url VARCHAR(300), 
	desc_pagina_atribucion_url VARCHAR(500) NOT NULL, 
	desc_fuente VARCHAR(60) NOT NULL, 
	fecha_consulta DATE NOT NULL, 
	PRIMARY KEY (id_imagen_especie), 
	CONSTRAINT uq_imagen_especie_especie UNIQUE (id_especie_planta), 
	CONSTRAINT chk_imagen_especie_archivo CHECK (trim(desc_archivo) <> ''), 
	CONSTRAINT fk_imagen_especie_especie FOREIGN KEY(id_especie_planta) REFERENCES tbl_especie_planta (id_especie_planta), 
	CONSTRAINT fk_imagen_especie_licencia FOREIGN KEY(id_licencia_imagen) REFERENCES tbl_licencia_imagen (id_licencia_imagen)
)""",
    """CREATE TABLE tbl_especie_fuente (
	id_especie_planta SMALLINT NOT NULL, 
	id_fuente_datos_botanicos SMALLINT NOT NULL, 
	desc_url VARCHAR(500), 
	desc_licencia_texto VARCHAR(300) NOT NULL, 
	fecha_consulta DATE NOT NULL, 
	CONSTRAINT pk_especie_fuente PRIMARY KEY (id_especie_planta, id_fuente_datos_botanicos), 
	CONSTRAINT fk_especie_fuente_especie FOREIGN KEY(id_especie_planta) REFERENCES tbl_especie_planta (id_especie_planta), 
	CONSTRAINT fk_especie_fuente_fuente FOREIGN KEY(id_fuente_datos_botanicos) REFERENCES tbl_fuente_datos_botanicos (id_fuente_datos_botanicos)
)""",
    """CREATE TABLE tbl_planta_dispositivo (
	id_planta_dispositivo INTEGER NOT NULL, 
	id_dispositivo INTEGER NOT NULL, 
	num_version INTEGER NOT NULL, 
	id_especie_planta SMALLINT, 
	id_estado_identificacion SMALLINT NOT NULL, 
	id_fuente_datos_botanicos SMALLINT NOT NULL, 
	desc_nombre_personalizado VARCHAR(80), 
	desc_notas TEXT, 
	desc_version_catalogo VARCHAR(20), 
	fecha_vigencia_desde DATETIME NOT NULL, 
	fecha_vigencia_hasta DATETIME, 
	desc_asignador VARCHAR(120) NOT NULL, 
	PRIMARY KEY (id_planta_dispositivo), 
	CONSTRAINT uq_planta_dispositivo_version UNIQUE (id_dispositivo, num_version), 
	CONSTRAINT chk_planta_dispositivo_version CHECK (num_version >= 1), 
	CONSTRAINT chk_planta_dispositivo_identidad CHECK (id_especie_planta IS NOT NULL OR (desc_nombre_personalizado IS NOT NULL AND trim(desc_nombre_personalizado) <> '')), 
	CONSTRAINT chk_planta_dispositivo_nombre CHECK (desc_nombre_personalizado IS NULL OR (trim(desc_nombre_personalizado) <> '' AND length(desc_nombre_personalizado) <= 80)), 
	CONSTRAINT chk_planta_dispositivo_notas CHECK (desc_notas IS NULL OR length(desc_notas) <= 500), 
	CONSTRAINT chk_planta_dispositivo_vigencia CHECK (fecha_vigencia_hasta IS NULL OR fecha_vigencia_hasta >= fecha_vigencia_desde), 
	CONSTRAINT fk_planta_dispositivo_dispositivo FOREIGN KEY(id_dispositivo) REFERENCES tbl_dispositivo (id_dispositivo) ON DELETE CASCADE, 
	CONSTRAINT fk_planta_dispositivo_especie FOREIGN KEY(id_especie_planta) REFERENCES tbl_especie_planta (id_especie_planta), 
	CONSTRAINT fk_planta_dispositivo_estado FOREIGN KEY(id_estado_identificacion) REFERENCES tbl_estado_identificacion (id_estado_identificacion), 
	CONSTRAINT fk_planta_dispositivo_fuente FOREIGN KEY(id_fuente_datos_botanicos) REFERENCES tbl_fuente_datos_botanicos (id_fuente_datos_botanicos)
)""",
    """CREATE UNIQUE INDEX idx_planta_dispositivo_vigente ON tbl_planta_dispositivo (id_dispositivo) WHERE fecha_vigencia_hasta IS NULL""",
    """CREATE INDEX idx_planta_dispositivo_desde ON tbl_planta_dispositivo (id_dispositivo, fecha_vigencia_desde)""",
]

TRIGGER = """CREATE TRIGGER trg_planta_dispositivo_inmutable BEFORE UPDATE ON tbl_planta_dispositivo
WHEN NOT (
  OLD.fecha_vigencia_hasta IS NULL AND NEW.fecha_vigencia_hasta IS NOT NULL
  AND NEW.id_planta_dispositivo = OLD.id_planta_dispositivo
  AND NEW.id_dispositivo = OLD.id_dispositivo
  AND NEW.num_version = OLD.num_version
  AND NEW.id_especie_planta IS OLD.id_especie_planta
  AND NEW.id_estado_identificacion = OLD.id_estado_identificacion
  AND NEW.id_fuente_datos_botanicos = OLD.id_fuente_datos_botanicos
  AND NEW.desc_nombre_personalizado IS OLD.desc_nombre_personalizado
  AND NEW.desc_notas IS OLD.desc_notas
  AND NEW.desc_version_catalogo IS OLD.desc_version_catalogo
  AND NEW.fecha_vigencia_desde = OLD.fecha_vigencia_desde
  AND NEW.desc_asignador = OLD.desc_asignador)
BEGIN SELECT RAISE(ABORT, 'tbl_planta_dispositivo sólo admite cerrar la vigencia'); END"""

GRUPO_PLANTA = [
    [1, "suculenta_roseta", "Suculenta en roseta"],
    [2, "suculenta_hoja_gruesa", "Suculenta de hoja gruesa"],
    [3, "rastrera", "Rastrera o colgante"],
    [4, "interior", "Planta de interior"],
    [5, "otra", "Otra"],
]
NIVEL_DIFICULTAD = [
    [1, "facil", "Fácil"],
    [2, "media", "Media"],
    [3, "dificil", "Difícil"],
]
FUENTE_DATOS_BOTANICOS = [
    [1, "gbif", "GBIF (taxonomía y sinónimos)"],
    [2, "wikipedia_es", "Wikipedia en español"],
    [3, "wikipedia_en", "Wikipedia en inglés"],
    [4, "aspca", "ASPCA (toxicidad)"],
    [5, "wikimedia_commons", "Wikimedia Commons (imágenes)"],
    [6, "perenual", "Perenual (cuidado, proveedor opcional)"],
    [7, "curado_proyecto", "Curaduría del proyecto"],
    [8, "manual_usuario", "Perfil manual escrito por una persona"],
]
LICENCIA_IMAGEN = [
    [1, "CC0", "CC0 (dedicación al dominio público)"],
    [2, "CC_BY", "CC BY (atribución)"],
    [3, "CC_BY_SA", "CC BY-SA (atribución, compartir igual)"],
    [4, "DOMINIO_PUBLICO", "Dominio público"],
]
ESTADO_IDENTIFICACION = [
    [1, "CONFIRMADA", "Confirmada"],
    [2, "TENTATIVA", "Tentativa (pendiente de confirmación)"],
    [3, "NO_CONFIRMADA", "No confirmada"],
]
ESPECIES = [
    [
        1,
        "callisia_navicularis",
        "Callisia navicularis",
        "Commelinaceae",
        3,
        1,
        5303419,
        "accepted",
        "2026-12-03.1",
    ],
    [
        2,
        "callisia_repens",
        "Callisia repens",
        "Commelinaceae",
        3,
        1,
        5303420,
        "accepted",
        "2026-12-03.1",
    ],
    [
        3,
        "echeveria_elegans",
        "Echeveria elegans",
        "Crassulaceae",
        1,
        1,
        8315197,
        "accepted",
        "2026-12-03.1",
    ],
    [
        4,
        "haworthiopsis_attenuata",
        "Haworthiopsis attenuata",
        "Asphodelaceae",
        1,
        1,
        9388529,
        "accepted",
        "2026-12-03.1",
    ],
    [
        5,
        "crassula_ovata",
        "Crassula ovata",
        "Crassulaceae",
        2,
        1,
        5362063,
        "accepted",
        "2026-12-03.1",
    ],
    [
        6,
        "crassula_pellucida",
        "Crassula pellucida",
        "Crassulaceae",
        3,
        1,
        8028273,
        "accepted",
        "2026-12-03.1",
    ],
    [
        7,
        "peperomia_obtusifolia",
        "Peperomia obtusifolia",
        "Piperaceae",
        4,
        1,
        3086423,
        "accepted",
        "2026-12-03.1",
    ],
    [
        8,
        "pilea_peperomioides",
        "Pilea peperomioides",
        "Urticaceae",
        4,
        1,
        5669632,
        "accepted",
        "2026-12-03.1",
    ],
    [
        9,
        "fittonia_albivenis",
        "Fittonia albivenis",
        "Acanthaceae",
        3,
        2,
        5574508,
        "accepted",
        "2026-12-03.1",
    ],
    [
        10,
        "sedum_rubrotinctum",
        "Sedum × rubrotinctum",
        "Crassulaceae",
        2,
        1,
        5688562,
        "accepted",
        "2026-12-03.1",
    ],
    [
        11,
        "tradescantia_pallida",
        "Tradescantia pallida",
        "Commelinaceae",
        3,
        1,
        2765221,
        "accepted",
        "2026-12-03.1",
    ],
    [
        12,
        "tradescantia_zebrina",
        "Tradescantia zebrina",
        "Commelinaceae",
        3,
        1,
        2765359,
        "accepted",
        "2026-12-03.1",
    ],
]
IMAGENES = [
    [
        1,
        "plantas/callisia_navicularis.webp",
        "plantas/callisia_navicularis-m.webp",
        800,
        600,
        "File:Tradescantia navicularis 2017-09-26 4447.jpg",
        "Salicyna",
        3,
        "CC BY-SA 4.0",
        "https://creativecommons.org/licenses/by-sa/4.0",
        "https://commons.wikimedia.org/wiki/File:Tradescantia_navicularis_2017-09-26_4447.jpg",
        "Wikimedia Commons",
        "2026-12-03",
    ],
    [
        2,
        "plantas/callisia_repens.webp",
        "plantas/callisia_repens-m.webp",
        800,
        600,
        "File:Callisia repens starr.jpg",
        "Forest and Kim Starr",
        2,
        "CC BY 2.0",
        "https://creativecommons.org/licenses/by/2.0",
        "https://commons.wikimedia.org/wiki/File:Callisia_repens_starr.jpg",
        "Wikimedia Commons",
        "2026-12-03",
    ],
    [
        3,
        "plantas/echeveria_elegans.webp",
        "plantas/echeveria_elegans-m.webp",
        800,
        600,
        "File:Echeveria elegans Edinburg botanical garden 03.jpg",
        "Syrio",
        3,
        "CC BY-SA 4.0",
        "https://creativecommons.org/licenses/by-sa/4.0",
        "https://commons.wikimedia.org/wiki/File:Echeveria_elegans_Edinburg_botanical_garden_03.jpg",
        "Wikimedia Commons",
        "2026-12-03",
    ],
    [
        4,
        "plantas/haworthiopsis_attenuata.webp",
        "plantas/haworthiopsis_attenuata-m.webp",
        600,
        800,
        "File:Haworthiopsis attenuata in pot.jpg",
        "Dandy1022",
        3,
        "CC BY-SA 4.0",
        "https://creativecommons.org/licenses/by-sa/4.0",
        "https://commons.wikimedia.org/wiki/File:Haworthiopsis_attenuata_in_pot.jpg",
        "Wikimedia Commons",
        "2026-12-03",
    ],
    [
        5,
        "plantas/crassula_ovata.webp",
        "plantas/crassula_ovata-m.webp",
        800,
        532,
        "File:Crassula ovata - Göttingen.jpg",
        "Illustratedjc",
        3,
        "CC BY-SA 4.0",
        "https://creativecommons.org/licenses/by-sa/4.0",
        "https://commons.wikimedia.org/wiki/File:Crassula_ovata_-_G%C3%B6ttingen.jpg",
        "Wikimedia Commons",
        "2026-12-03",
    ],
    [
        6,
        "plantas/crassula_pellucida.webp",
        "plantas/crassula_pellucida-m.webp",
        800,
        600,
        "File:Crassula pellucida marginalis Variegata (6191711725).jpg",
        "stephen boisvert from Chicago, United States",
        2,
        "CC BY 2.0",
        "https://creativecommons.org/licenses/by/2.0",
        "https://commons.wikimedia.org/wiki/File:Crassula_pellucida_marginalis_Variegata_(6191711725).jpg",
        "Wikimedia Commons",
        "2026-12-03",
    ],
    [
        7,
        "plantas/peperomia_obtusifolia.webp",
        "plantas/peperomia_obtusifolia-m.webp",
        800,
        457,
        "File:Peperomia obtusifolia, Conservatorio botánico, Fort Wayne, Indiana, Estados Unidos, 2012-11-12, DD 01.jpg",
        "Diego Delso",
        3,
        "CC BY-SA 3.0",
        "https://creativecommons.org/licenses/by-sa/3.0",
        "https://commons.wikimedia.org/wiki/File:Peperomia_obtusifolia,_Conservatorio_bot%C3%A1nico,_Fort_Wayne,_Indiana,_Estados_Unidos,_2012-11-12,_DD_01.jpg",
        "Wikimedia Commons",
        "2026-12-03",
    ],
    [
        8,
        "plantas/pilea_peperomioides.webp",
        "plantas/pilea_peperomioides-m.webp",
        800,
        533,
        "File:Pilea peperomioides - Ботаничка градина Скопје (2).jpg",
        "Dandarmkd",
        3,
        "CC BY-SA 4.0",
        "https://creativecommons.org/licenses/by-sa/4.0",
        "https://commons.wikimedia.org/wiki/File:Pilea_peperomioides_-_%D0%91%D0%BE%D1%82%D0%B0%D0%BD%D0%B8%D1%87%D0%BA%D0%B0_%D0%B3%D1%80%D0%B0%D0%B4%D0%B8%D0%BD%D0%B0_%D0%A1%D0%BA%D0%BE%D0%BF%D1%98%D0%B5_(2).jpg",
        "Wikimedia Commons",
        "2026-12-03",
    ],
    [
        9,
        "plantas/fittonia_albivenis.webp",
        "plantas/fittonia_albivenis-m.webp",
        800,
        600,
        "File:Fittonia albivenis Fitonia białożyłkowa 2024-02-29 Graz 01.jpg",
        "Agnieszka Kwiecień, Nova",
        3,
        "CC BY-SA 4.0",
        "https://creativecommons.org/licenses/by-sa/4.0",
        "https://commons.wikimedia.org/wiki/File:Fittonia_albivenis_Fitonia_bia%C5%82o%C5%BCy%C5%82kowa_2024-02-29_Graz_01.jpg",
        "Wikimedia Commons",
        "2026-12-03",
    ],
    [
        10,
        "plantas/sedum_rubrotinctum.webp",
        "plantas/sedum_rubrotinctum-m.webp",
        800,
        534,
        "File:Sedum rubrotinctum kz1.jpg",
        "Krzysztof Ziarnek, Kenraiz",
        3,
        "CC BY-SA 4.0",
        "https://creativecommons.org/licenses/by-sa/4.0",
        "https://commons.wikimedia.org/wiki/File:Sedum_rubrotinctum_kz1.jpg",
        "Wikimedia Commons",
        "2026-12-03",
    ],
    [
        11,
        "plantas/tradescantia_pallida.webp",
        "plantas/tradescantia_pallida-m.webp",
        800,
        533,
        "File:Tradescantia pallida - Ботаничка градина Скопје (1).jpg",
        "Dandarmkd",
        3,
        "CC BY-SA 4.0",
        "https://creativecommons.org/licenses/by-sa/4.0",
        "https://commons.wikimedia.org/wiki/File:Tradescantia_pallida_-_%D0%91%D0%BE%D1%82%D0%B0%D0%BD%D0%B8%D1%87%D0%BA%D0%B0_%D0%B3%D1%80%D0%B0%D0%B4%D0%B8%D0%BD%D0%B0_%D0%A1%D0%BA%D0%BE%D0%BF%D1%98%D0%B5_(1).jpg",
        "Wikimedia Commons",
        "2026-12-03",
    ],
    [
        12,
        "plantas/tradescantia_zebrina.webp",
        "plantas/tradescantia_zebrina-m.webp",
        800,
        640,
        "File:20260317 Tradescantia zebrina 01.jpg",
        "Flocci Nivis",
        2,
        "CC BY 4.0",
        "https://creativecommons.org/licenses/by/4.0",
        "https://commons.wikimedia.org/wiki/File:20260317_Tradescantia_zebrina_01.jpg",
        "Wikimedia Commons",
        "2026-12-03",
    ],
]
FUENTES = [
    [
        1,
        1,
        "https://www.gbif.org/species/5303419",
        "CC BY 4.0 (datos taxonómicos de GBIF)",
        "2026-12-03",
    ],
    [
        1,
        3,
        "https://en.wikipedia.org/wiki/Callisia_navicularis",
        "CC BY-SA 4.0 (sólo consultada; el texto del catálogo es redacción propia)",
        "2026-12-03",
    ],
    [
        1,
        5,
        "https://commons.wikimedia.org/wiki/File:Tradescantia_navicularis_2017-09-26_4447.jpg",
        "CC BY-SA 4.0",
        "2026-12-03",
    ],
    [
        1,
        7,
        None,
        "Redacción propia del proyecto Jardín IoT (UdeA); hechos de las fuentes citadas.",
        "2026-12-03",
    ],
    [
        2,
        1,
        "https://www.gbif.org/species/5303420",
        "CC BY 4.0 (datos taxonómicos de GBIF)",
        "2026-12-03",
    ],
    [
        2,
        3,
        "https://en.wikipedia.org/wiki/Callisia_repens",
        "CC BY-SA 4.0 (sólo consultada; el texto del catálogo es redacción propia)",
        "2026-12-03",
    ],
    [
        2,
        5,
        "https://commons.wikimedia.org/wiki/File:Callisia_repens_starr.jpg",
        "CC BY 2.0",
        "2026-12-03",
    ],
    [
        2,
        7,
        None,
        "Redacción propia del proyecto Jardín IoT (UdeA); hechos de las fuentes citadas.",
        "2026-12-03",
    ],
    [
        3,
        1,
        "https://www.gbif.org/species/8315197",
        "CC BY 4.0 (datos taxonómicos de GBIF)",
        "2026-12-03",
    ],
    [
        3,
        2,
        "https://es.wikipedia.org/wiki/Echeveria_elegans",
        "CC BY-SA 4.0 (sólo consultada; el texto del catálogo es redacción propia)",
        "2026-12-03",
    ],
    [
        3,
        3,
        "https://en.wikipedia.org/wiki/Echeveria_elegans",
        "CC BY-SA 4.0 (sólo consultada; el texto del catálogo es redacción propia)",
        "2026-12-03",
    ],
    [
        3,
        5,
        "https://commons.wikimedia.org/wiki/File:Echeveria_elegans_Edinburg_botanical_garden_03.jpg",
        "CC BY-SA 4.0",
        "2026-12-03",
    ],
    [
        3,
        7,
        None,
        "Redacción propia del proyecto Jardín IoT (UdeA); hechos de las fuentes citadas.",
        "2026-12-03",
    ],
    [
        4,
        1,
        "https://www.gbif.org/species/9388529",
        "CC BY 4.0 (datos taxonómicos de GBIF)",
        "2026-12-03",
    ],
    [
        4,
        2,
        "https://es.wikipedia.org/wiki/Haworthiopsis_attenuata",
        "CC BY-SA 4.0 (sólo consultada; el texto del catálogo es redacción propia)",
        "2026-12-03",
    ],
    [
        4,
        3,
        "https://en.wikipedia.org/wiki/Haworthiopsis_attenuata",
        "CC BY-SA 4.0 (sólo consultada; el texto del catálogo es redacción propia)",
        "2026-12-03",
    ],
    [
        4,
        4,
        "https://www.aspca.org/pet-care/animal-poison-control/toxic-and-non-toxic-plants/zebra-haworthia",
        "© ASPCA (sólo se cita el dato de toxicidad, con enlace a la fuente)",
        "2026-12-03",
    ],
    [
        4,
        5,
        "https://commons.wikimedia.org/wiki/File:Haworthiopsis_attenuata_in_pot.jpg",
        "CC BY-SA 4.0",
        "2026-12-03",
    ],
    [
        4,
        7,
        None,
        "Redacción propia del proyecto Jardín IoT (UdeA); hechos de las fuentes citadas.",
        "2026-12-03",
    ],
    [
        5,
        1,
        "https://www.gbif.org/species/5362063",
        "CC BY 4.0 (datos taxonómicos de GBIF)",
        "2026-12-03",
    ],
    [
        5,
        2,
        "https://es.wikipedia.org/wiki/Crassula_ovata",
        "CC BY-SA 4.0 (sólo consultada; el texto del catálogo es redacción propia)",
        "2026-12-03",
    ],
    [
        5,
        3,
        "https://en.wikipedia.org/wiki/Crassula_ovata",
        "CC BY-SA 4.0 (sólo consultada; el texto del catálogo es redacción propia)",
        "2026-12-03",
    ],
    [
        5,
        4,
        "https://www.aspca.org/pet-care/animal-poison-control/toxic-and-non-toxic-plants/jade-plant",
        "© ASPCA (sólo se cita el dato de toxicidad, con enlace a la fuente)",
        "2026-12-03",
    ],
    [
        5,
        5,
        "https://commons.wikimedia.org/wiki/File:Crassula_ovata_-_G%C3%B6ttingen.jpg",
        "CC BY-SA 4.0",
        "2026-12-03",
    ],
    [
        5,
        7,
        None,
        "Redacción propia del proyecto Jardín IoT (UdeA); hechos de las fuentes citadas.",
        "2026-12-03",
    ],
    [
        6,
        1,
        "https://www.gbif.org/species/8028273",
        "CC BY 4.0 (datos taxonómicos de GBIF)",
        "2026-12-03",
    ],
    [
        6,
        3,
        "https://en.wikipedia.org/wiki/Crassula_pellucida",
        "CC BY-SA 4.0 (sólo consultada; el texto del catálogo es redacción propia)",
        "2026-12-03",
    ],
    [
        6,
        5,
        "https://commons.wikimedia.org/wiki/File:Crassula_pellucida_marginalis_Variegata_(6191711725).jpg",
        "CC BY 2.0",
        "2026-12-03",
    ],
    [
        6,
        7,
        None,
        "Redacción propia del proyecto Jardín IoT (UdeA); hechos de las fuentes citadas.",
        "2026-12-03",
    ],
    [
        7,
        1,
        "https://www.gbif.org/species/3086423",
        "CC BY 4.0 (datos taxonómicos de GBIF)",
        "2026-12-03",
    ],
    [
        7,
        2,
        "https://es.wikipedia.org/wiki/Peperomia_obtusifolia",
        "CC BY-SA 4.0 (sólo consultada; el texto del catálogo es redacción propia)",
        "2026-12-03",
    ],
    [
        7,
        3,
        "https://en.wikipedia.org/wiki/Peperomia_obtusifolia",
        "CC BY-SA 4.0 (sólo consultada; el texto del catálogo es redacción propia)",
        "2026-12-03",
    ],
    [
        7,
        4,
        "https://www.aspca.org/pet-care/animal-poison-control/toxic-and-non-toxic-plants/baby-rubber-plant",
        "© ASPCA (sólo se cita el dato de toxicidad, con enlace a la fuente)",
        "2026-12-03",
    ],
    [
        7,
        5,
        "https://commons.wikimedia.org/wiki/File:Peperomia_obtusifolia,_Conservatorio_bot%C3%A1nico,_Fort_Wayne,_Indiana,_Estados_Unidos,_2012-11-12,_DD_01.jpg",
        "CC BY-SA 3.0",
        "2026-12-03",
    ],
    [
        7,
        7,
        None,
        "Redacción propia del proyecto Jardín IoT (UdeA); hechos de las fuentes citadas.",
        "2026-12-03",
    ],
    [
        8,
        1,
        "https://www.gbif.org/species/5669632",
        "CC BY 4.0 (datos taxonómicos de GBIF)",
        "2026-12-03",
    ],
    [
        8,
        2,
        "https://es.wikipedia.org/wiki/Pilea_peperomioides",
        "CC BY-SA 4.0 (sólo consultada; el texto del catálogo es redacción propia)",
        "2026-12-03",
    ],
    [
        8,
        3,
        "https://en.wikipedia.org/wiki/Pilea_peperomioides",
        "CC BY-SA 4.0 (sólo consultada; el texto del catálogo es redacción propia)",
        "2026-12-03",
    ],
    [
        8,
        5,
        "https://commons.wikimedia.org/wiki/File:Pilea_peperomioides_-_%D0%91%D0%BE%D1%82%D0%B0%D0%BD%D0%B8%D1%87%D0%BA%D0%B0_%D0%B3%D1%80%D0%B0%D0%B4%D0%B8%D0%BD%D0%B0_%D0%A1%D0%BA%D0%BE%D0%BF%D1%98%D0%B5_(2).jpg",
        "CC BY-SA 4.0",
        "2026-12-03",
    ],
    [
        8,
        7,
        None,
        "Redacción propia del proyecto Jardín IoT (UdeA); hechos de las fuentes citadas.",
        "2026-12-03",
    ],
    [
        9,
        1,
        "https://www.gbif.org/species/5574508",
        "CC BY 4.0 (datos taxonómicos de GBIF)",
        "2026-12-03",
    ],
    [
        9,
        3,
        "https://en.wikipedia.org/wiki/Fittonia_albivenis",
        "CC BY-SA 4.0 (sólo consultada; el texto del catálogo es redacción propia)",
        "2026-12-03",
    ],
    [
        9,
        4,
        "https://www.aspca.org/pet-care/animal-poison-control/toxic-and-non-toxic-plants/nerve-plant",
        "© ASPCA (sólo se cita el dato de toxicidad, con enlace a la fuente)",
        "2026-12-03",
    ],
    [
        9,
        5,
        "https://commons.wikimedia.org/wiki/File:Fittonia_albivenis_Fitonia_bia%C5%82o%C5%BCy%C5%82kowa_2024-02-29_Graz_01.jpg",
        "CC BY-SA 4.0",
        "2026-12-03",
    ],
    [
        9,
        7,
        None,
        "Redacción propia del proyecto Jardín IoT (UdeA); hechos de las fuentes citadas.",
        "2026-12-03",
    ],
    [
        10,
        1,
        "https://www.gbif.org/species/5688562",
        "CC BY 4.0 (datos taxonómicos de GBIF)",
        "2026-12-03",
    ],
    [
        10,
        3,
        "https://en.wikipedia.org/wiki/Sedum_rubrotinctum",
        "CC BY-SA 4.0 (sólo consultada; el texto del catálogo es redacción propia)",
        "2026-12-03",
    ],
    [
        10,
        5,
        "https://commons.wikimedia.org/wiki/File:Sedum_rubrotinctum_kz1.jpg",
        "CC BY-SA 4.0",
        "2026-12-03",
    ],
    [
        10,
        7,
        None,
        "Redacción propia del proyecto Jardín IoT (UdeA); hechos de las fuentes citadas.",
        "2026-12-03",
    ],
    [
        11,
        1,
        "https://www.gbif.org/species/2765221",
        "CC BY 4.0 (datos taxonómicos de GBIF)",
        "2026-12-03",
    ],
    [
        11,
        2,
        "https://es.wikipedia.org/wiki/Tradescantia_pallida",
        "CC BY-SA 4.0 (sólo consultada; el texto del catálogo es redacción propia)",
        "2026-12-03",
    ],
    [
        11,
        3,
        "https://en.wikipedia.org/wiki/Tradescantia_pallida",
        "CC BY-SA 4.0 (sólo consultada; el texto del catálogo es redacción propia)",
        "2026-12-03",
    ],
    [
        11,
        4,
        "https://www.aspca.org/pet-care/animal-poison-control/toxic-and-non-toxic-plants/inch-plant",
        "© ASPCA (sólo se cita el dato de toxicidad, con enlace a la fuente)",
        "2026-12-03",
    ],
    [
        11,
        5,
        "https://commons.wikimedia.org/wiki/File:Tradescantia_pallida_-_%D0%91%D0%BE%D1%82%D0%B0%D0%BD%D0%B8%D1%87%D0%BA%D0%B0_%D0%B3%D1%80%D0%B0%D0%B4%D0%B8%D0%BD%D0%B0_%D0%A1%D0%BA%D0%BE%D0%BF%D1%98%D0%B5_(1).jpg",
        "CC BY-SA 4.0",
        "2026-12-03",
    ],
    [
        11,
        7,
        None,
        "Redacción propia del proyecto Jardín IoT (UdeA); hechos de las fuentes citadas.",
        "2026-12-03",
    ],
    [
        12,
        1,
        "https://www.gbif.org/species/2765359",
        "CC BY 4.0 (datos taxonómicos de GBIF)",
        "2026-12-03",
    ],
    [
        12,
        3,
        "https://en.wikipedia.org/wiki/Tradescantia_zebrina",
        "CC BY-SA 4.0 (sólo consultada; el texto del catálogo es redacción propia)",
        "2026-12-03",
    ],
    [
        12,
        4,
        "https://www.aspca.org/pet-care/animal-poison-control/toxic-and-non-toxic-plants/inch-plant",
        "© ASPCA (sólo se cita el dato de toxicidad, con enlace a la fuente)",
        "2026-12-03",
    ],
    [
        12,
        5,
        "https://commons.wikimedia.org/wiki/File:20260317_Tradescantia_zebrina_01.jpg",
        "CC BY 4.0",
        "2026-12-03",
    ],
    [
        12,
        7,
        None,
        "Redacción propia del proyecto Jardín IoT (UdeA); hechos de las fuentes citadas.",
        "2026-12-03",
    ],
]
ACCIONES = [(9, "plant.assign", "Asignación de una planta a un dispositivo")]

CATALOGOS = {
    "tbl_grupo_planta": GRUPO_PLANTA,
    "tbl_nivel_dificultad": NIVEL_DIFICULTAD,
    "tbl_fuente_datos_botanicos": FUENTE_DATOS_BOTANICOS,
    "tbl_licencia_imagen": LICENCIA_IMAGEN,
    "tbl_estado_identificacion": ESTADO_IDENTIFICACION,
}


def _q(v: object) -> str:
    if v is None:
        return "NULL"
    if isinstance(v, int):
        return str(v)
    return "'" + str(v).replace("'", "''") + "'"


def _insert(table: str, cols: list[str], rows: list[list[object]]) -> None:
    for r in rows:
        values = ", ".join(_q(v) for v in r)
        op.execute(f"INSERT INTO {table} ({', '.join(cols)}) VALUES ({values})")  # noqa: S608 - semillas congeladas


def upgrade() -> None:
    for stmt in TABLES_DDL[:5]:  # catálogos
        op.execute(stmt)
    for table, rows in CATALOGOS.items():
        stem = table.removeprefix("tbl_")
        _insert(table, [f"id_{stem}", f"cod_{stem}", f"desc_{stem}"], rows)
    _insert(
        "tbl_tipo_accion_auditoria",
        ["id_tipo_accion_auditoria", "cod_tipo_accion_auditoria", "desc_tipo_accion_auditoria"],
        [list(a) for a in ACCIONES],
    )
    for stmt in TABLES_DDL[5:]:
        op.execute(stmt)
    _insert(
        "tbl_especie_planta",
        ["id_especie_planta", "cod_especie_planta", "desc_nombre_cientifico", "desc_familia",
         "id_grupo_planta", "id_nivel_dificultad", "num_gbif_id", "desc_estado_gbif", "desc_version_catalogo"],
        ESPECIES,
    )  # fmt: skip
    _insert(
        "tbl_imagen_especie",
        ["id_especie_planta", "desc_archivo", "desc_miniatura", "num_ancho", "num_alto", "desc_titulo",
         "desc_autor", "id_licencia_imagen", "desc_licencia_nombre", "desc_licencia_url",
         "desc_pagina_atribucion_url", "desc_fuente", "fecha_consulta"],
        IMAGENES,
    )  # fmt: skip
    _insert(
        "tbl_especie_fuente",
        ["id_especie_planta", "id_fuente_datos_botanicos", "desc_url", "desc_licencia_texto", "fecha_consulta"],
        FUENTES,
    )  # fmt: skip
    op.execute(TRIGGER)


def downgrade() -> None:
    op.execute("DROP TRIGGER IF EXISTS trg_planta_dispositivo_inmutable")
    for table in (
        "tbl_planta_dispositivo", "tbl_especie_fuente", "tbl_imagen_especie", "tbl_especie_planta",
        "tbl_estado_identificacion", "tbl_licencia_imagen", "tbl_fuente_datos_botanicos",
        "tbl_nivel_dificultad", "tbl_grupo_planta",
    ):  # fmt: skip
        op.execute(f"DROP TABLE IF EXISTS {table}")
    op.execute("DELETE FROM tbl_tipo_accion_auditoria WHERE id_tipo_accion_auditoria = 9")
