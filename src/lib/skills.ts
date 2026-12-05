/**
 * The skills lexicon behind the posting gap analysis (see gap.ts).
 *
 * Why a lexicon and not a model: the question gap analysis answers is "would a
 * literal keyword search for what this posting asks for find my CV?", and
 * that is what recruiter search and ATS ranking actually run. A literal list
 * answers it exactly, for free, with an auditable reason for every verdict.
 * A model is better at the semantic question ("does this experience amount to
 * what they want?"), and that belongs to drafting (§12), which needs a model
 * anyway.
 *
 * The cost is coverage: a term not listed here is invisible to the per-skill
 * verdicts. gap.ts partly compensates by surfacing tech-shaped words it did
 * not recognize, so a missing entry shows up as a prompt to add one.
 *
 * Conventions:
 * - `aliases` are matched case-insensitively, with spaces and hyphens
 *   interchangeable. The name itself is always an alias.
 * - `patterns` are for words that are also ordinary English — Go, Swift,
 *   Excel, REST — and are matched case-sensitively with extra guards.
 * - `family` groups substitutes. A posting asking for AWS when the CV lists
 *   GCP is a different conversation from one where the CV lists no cloud.
 * - Bias toward software, data and ML roles, which is what this is used for.
 * - No soft skills. "Communication" and "ownership" appear in every posting and
 *   every CV, so a verdict on them distinguishes nothing.
 * - Bare words that collide with ordinary usage are left out rather than
 *   guarded: "spring" (a season), "security" ("job security"), "apollo" (a
 *   hospital chain that hires engineers). Their longer forms are listed.
 */

export type SkillCategory =
  | "language"
  | "frontend"
  | "backend"
  | "database"
  | "cloud"
  | "devops"
  | "data"
  | "ml"
  | "mobile"
  | "testing"
  | "practice"
  | "tool";

export type Skill = {
  name: string;
  category: SkillCategory;
  aliases: readonly string[];
  patterns?: readonly RegExp[];
  family?: string;
};

type Opts = { patterns?: readonly RegExp[]; family?: string; nameIsAlias?: boolean };

function s(name: string, category: SkillCategory, aliases: readonly string[], opts: Opts = {}): Skill {
  const all = opts.nameIsAlias === false ? aliases : [name.toLowerCase(), ...aliases];
  return {
    name,
    category,
    aliases: [...new Set(all)],
    ...(opts.patterns ? { patterns: opts.patterns } : {}),
    ...(opts.family ? { family: opts.family } : {}),
  };
}

/** Capitalized-only match for words that are also ordinary English. */
const capital = (word: string) => new RegExp(`(?<![\\p{L}\\p{N}])${word}(?![\\p{L}\\p{N}])`, "gu");

export const SKILLS: readonly Skill[] = [
  // Languages
  s("Python", "language", ["python3"]),
  s("Java", "language", ["core java", "java 8", "java 11", "java 17", "java 21"], { family: "jvm" }),
  s("JavaScript", "language", ["js", "ecmascript", "es6"]),
  s("TypeScript", "language", []),
  s("C", "language", ["c programming", "c language"], {
    nameIsAlias: false,
    patterns: [
      /(?<![\p{L}\p{N}+#.\-])(?<!(?:Series|Grade|Level|Type|Part|Section|Class|Plan|Vitamin)\s)C(?![\p{L}\p{N}+#\-])/gu,
    ],
  }),
  s("C++", "language", ["cpp", "c plus plus"]),
  s("C#", "language", ["csharp", "c sharp"]),
  s("Go", "language", ["golang"], {
    nameIsAlias: false,
    patterns: [
      /(?<![\p{L}\p{N}])Go(?![\p{L}\p{N}\-])(?!\s+(?:above|beyond|to|through|live|get|for|ahead|after|back|out|over|the extra|with)\b)/gu,
    ],
  }),
  s("Rust", "language", []),
  s("Kotlin", "language", [], { family: "jvm" }),
  s("Swift", "language", [], { nameIsAlias: false, patterns: [capital("Swift")] }),
  s("Objective-C", "language", ["objective c", "objc"]),
  s("Scala", "language", [], { family: "jvm" }),
  s("Ruby", "language", []),
  s("PHP", "language", []),
  s("R", "language", ["r programming", "r language", "rstudio"], {
    nameIsAlias: false,
    // Only inside a list ("Python, R, SQL") — anywhere else a lone R is an
    // initial, a grade or the start of R&D.
    patterns: [/(?<=(?:[,/(]\s?|\band\s))R(?=\s?[,/)]|\s+and\b|\s*$)/gmu],
  }),
  s("SQL", "language", ["t-sql", "pl/sql"]),
  s("Dart", "language", []),
  s("Bash", "language", ["shell scripting", "shell script", "shell scripts", "zsh"]),
  s("Haskell", "language", []),
  s("Elixir", "language", []),
  s("Perl", "language", []),
  s("MATLAB", "language", []),
  s("Solidity", "language", []),

  // Frontend
  s("React", "frontend", ["react.js", "reactjs"], { family: "frontend-framework" }),
  s("Next.js", "frontend", ["nextjs"]),
  s("Vue", "frontend", ["vue.js", "vuejs", "nuxt", "nuxt.js"], { family: "frontend-framework" }),
  s("Angular", "frontend", ["angularjs", "angular.js"], { family: "frontend-framework" }),
  s("Svelte", "frontend", ["sveltekit"], { family: "frontend-framework" }),
  s("Redux", "frontend", ["redux toolkit"]),
  s("HTML", "frontend", ["html5"]),
  s("CSS", "frontend", ["css3"]),
  s("Tailwind CSS", "frontend", ["tailwind", "tailwindcss"]),
  s("Sass", "frontend", ["scss"]),
  s("jQuery", "frontend", []),
  s("Webpack", "frontend", []),
  s("Vite", "frontend", []),
  s("Accessibility", "frontend", ["a11y", "wcag"]),

  // Backend
  s("Node.js", "backend", ["nodejs", "node"]),
  s("Express", "backend", ["express.js", "expressjs"], {
    nameIsAlias: false,
    patterns: [capital("Express")],
    family: "node-framework",
  }),
  s("NestJS", "backend", ["nest.js"], { family: "node-framework" }),
  s("Django", "backend", ["django rest framework", "drf"], { family: "python-web" }),
  s("Flask", "backend", [], { family: "python-web" }),
  s("FastAPI", "backend", [], { family: "python-web" }),
  s("Spring Boot", "backend", ["spring framework", "spring mvc", "springboot", "spring cloud"], {
    family: "jvm-web",
  }),
  s("Ruby on Rails", "backend", ["ror"], { patterns: [capital("Rails")] }),
  s("Laravel", "backend", []),
  s(".NET", "backend", ["dotnet", ".net core", "asp.net", "asp.net core"]),
  s("GraphQL", "backend", ["apollo graphql", "apollo server", "apollo client"]),
  s("gRPC", "backend", ["protobuf", "protocol buffers"]),
  s("REST APIs", "backend", ["restful", "restful apis", "rest api", "rest apis"], {
    nameIsAlias: false,
    patterns: [/(?<![\p{L}\p{N}])REST(?![\p{L}\p{N}])/gu],
  }),
  s("Microservices", "backend", ["microservice", "micro services", "service-oriented architecture", "soa"]),
  s("WebSockets", "backend", ["websocket", "socket.io"]),
  s("Kafka", "backend", ["apache kafka"], { family: "queue" }),
  s("RabbitMQ", "backend", [], { family: "queue" }),
  s("Amazon SQS", "backend", ["sqs"], { family: "queue" }),
  s("Pub/Sub", "backend", ["pubsub", "google pub/sub"], { family: "queue" }),
  s("Celery", "backend", []),

  // Databases
  s("PostgreSQL", "database", ["postgres", "psql"], { family: "sql-db" }),
  s("MySQL", "database", ["mariadb"], { family: "sql-db" }),
  s("SQL Server", "database", ["mssql", "microsoft sql server"], { family: "sql-db" }),
  s("Oracle Database", "database", ["oracle db"], { family: "sql-db" }),
  s("SQLite", "database", [], { family: "sql-db" }),
  s("MongoDB", "database", ["mongo"], { family: "document-db" }),
  s("DynamoDB", "database", ["dynamo db"], { family: "document-db" }),
  s("Firestore", "database", ["cloud firestore"], { family: "document-db" }),
  s("Cassandra", "database", ["apache cassandra", "scylladb"]),
  s("Redis", "database", ["memcached"]),
  s("Elasticsearch", "database", ["elastic search", "opensearch", "elk"]),
  s("NoSQL", "database", []),
  s("Neo4j", "database", []),
  s("Supabase", "database", []),
  s("Firebase", "database", []),
  s("Database design", "database", ["data modeling", "data modelling", "schema design", "database modeling"]),

  // Cloud
  s("AWS", "cloud", ["amazon web services"], { family: "cloud" }),
  s("GCP", "cloud", ["google cloud", "google cloud platform"], { family: "cloud" }),
  s("Azure", "cloud", ["microsoft azure"], { family: "cloud" }),
  s("AWS Lambda", "cloud", ["lambda functions"], { family: "serverless" }),
  s("Serverless", "cloud", ["cloud functions", "cloud run"], { family: "serverless" }),
  s("EC2", "cloud", []),
  s("S3", "cloud", ["amazon s3"]),
  s("Vercel", "cloud", [], { family: "paas" }),
  s("Heroku", "cloud", [], { family: "paas" }),

  // DevOps
  s("Docker", "devops", ["containerization", "containers", "docker compose"]),
  s("Kubernetes", "devops", ["k8s", "eks", "gke", "aks"]),
  s("Helm", "devops", []),
  s("Terraform", "devops", [], { family: "iac" }),
  s("Pulumi", "devops", [], { family: "iac" }),
  s("CloudFormation", "devops", [], { family: "iac" }),
  s("Ansible", "devops", []),
  s("CI/CD", "devops", [
    "ci cd",
    "continuous integration",
    "continuous delivery",
    "continuous deployment",
  ]),
  s("Jenkins", "devops", [], { family: "ci" }),
  s("GitHub Actions", "devops", [], { family: "ci" }),
  s("GitLab CI", "devops", ["gitlab ci/cd"], { family: "ci" }),
  s("CircleCI", "devops", [], { family: "ci" }),
  s("Linux", "devops", ["unix", "ubuntu"]),
  s("Nginx", "devops", []),
  s("Prometheus", "devops", [], { family: "observability" }),
  s("Grafana", "devops", [], { family: "observability" }),
  s("Datadog", "devops", [], { family: "observability" }),
  s("Observability", "devops", ["monitoring and alerting", "opentelemetry"]),
  s("Git", "tool", ["version control"]),

  // Data
  s("Pandas", "data", []),
  s("NumPy", "data", []),
  s("Apache Spark", "data", ["spark", "pyspark"], { family: "big-data" }),
  s("Hadoop", "data", ["hdfs", "hive"], { family: "big-data" }),
  s("Airflow", "data", ["apache airflow"], { family: "orchestration" }),
  s("dbt", "data", []),
  s("Flink", "data", ["apache flink"]),
  s("Snowflake", "data", [], { family: "warehouse" }),
  s("BigQuery", "data", [], { family: "warehouse" }),
  s("Redshift", "data", [], { family: "warehouse" }),
  s("Databricks", "data", [], { family: "warehouse" }),
  s("ETL", "data", ["elt", "data pipelines", "data pipeline"]),
  s("Data warehousing", "data", ["data warehouse"]),
  s("Tableau", "data", [], { family: "bi" }),
  s("Power BI", "data", ["powerbi"], { family: "bi" }),
  s("Looker", "data", [], { family: "bi" }),
  s("Excel", "data", ["ms excel", "microsoft excel", "advanced excel"], {
    nameIsAlias: false,
    patterns: [capital("Excel")],
  }),
  s("Statistics", "data", ["statistical analysis", "statistical modeling", "hypothesis testing"]),
  s("A/B testing", "data", ["ab testing", "a/b tests", "split testing"]),
  s("Jupyter", "data", ["jupyter notebook", "jupyter notebooks"]),
  s("Matplotlib", "data", ["seaborn"]),

  // ML
  s("Machine learning", "ml", ["ml"]),
  s("Deep learning", "ml", ["neural networks", "neural network"]),
  s("Artificial intelligence", "ml", ["ai"]),
  s("NLP", "ml", ["natural language processing"]),
  s("Computer vision", "ml", ["opencv"]),
  s("LLMs", "ml", ["llm", "large language model", "large language models"]),
  s("Generative AI", "ml", ["genai", "gen ai"]),
  s("RAG", "ml", ["retrieval augmented generation", "retrieval-augmented generation"]),
  s("Prompt engineering", "ml", []),
  s("LangChain", "ml", ["langgraph"]),
  s("Hugging Face", "ml", ["huggingface"]),
  s("PyTorch", "ml", [], { family: "ml-framework" }),
  s("TensorFlow", "ml", ["tf2"], { family: "ml-framework" }),
  s("Keras", "ml", [], { family: "ml-framework" }),
  s("JAX", "ml", [], { family: "ml-framework" }),
  s("scikit-learn", "ml", ["sklearn"]),
  s("MLOps", "ml", ["mlflow", "kubeflow"]),
  s("Vector databases", "ml", ["vector database", "pinecone", "pgvector", "weaviate", "faiss"]),

  // Mobile
  s("Android", "mobile", ["android sdk"]),
  s("iOS", "mobile", []),
  s("Flutter", "mobile", [], { family: "cross-platform" }),
  s("React Native", "mobile", [], { family: "cross-platform" }),
  s("SwiftUI", "mobile", []),
  s("Jetpack Compose", "mobile", []),

  // Testing
  s("Unit testing", "testing", ["unit tests", "unit test"]),
  s("Integration testing", "testing", ["integration tests", "end-to-end testing", "e2e testing", "e2e tests"]),
  s("TDD", "testing", ["test-driven development", "test driven development"]),
  s("Jest", "testing", [], { family: "js-test" }),
  s("Vitest", "testing", [], { family: "js-test" }),
  s("Mocha", "testing", [], { family: "js-test" }),
  s("Cypress", "testing", [], { family: "browser-test" }),
  s("Playwright", "testing", [], { family: "browser-test" }),
  s("Selenium", "testing", [], { family: "browser-test" }),
  s("JUnit", "testing", []),
  s("pytest", "testing", []),

  // Practices and fundamentals
  s("Data structures", "practice", ["data structure", "dsa"]),
  s("Algorithms", "practice", ["algorithm", "algorithmic", "dsa"]),
  s("System design", "practice", ["systems design", "high-level design", "low-level design", "hld", "lld"]),
  s("Distributed systems", "practice", ["distributed system", "distributed computing"]),
  s("Object-oriented programming", "practice", ["oop", "oops", "object oriented", "object-oriented design", "ood"]),
  s("Design patterns", "practice", ["design pattern"]),
  s("Concurrency", "practice", ["multithreading", "multi-threading", "multithreaded", "parallel programming"]),
  s("Operating systems", "practice", []),
  s("Computer networks", "practice", ["networking", "tcp/ip", "http/2"]),
  s("DBMS", "practice", ["database management systems"]),
  s("API design", "practice", []),
  s("Caching", "practice", []),
  s("Scalability", "practice", ["scalable systems", "high availability", "high-throughput", "low latency", "low-latency"]),
  s("Security", "practice", [
    "application security",
    "web security",
    "appsec",
    "owasp",
    "secure coding",
    "security best practices",
    "cybersecurity",
    "information security",
    "infosec",
  ], { nameIsAlias: false }),
  s("Authentication", "backend", ["oauth", "oauth2", "jwt", "openid connect", "sso", "single sign-on", "auth0"]),
  s("Agile", "practice", ["scrum", "kanban", "sprint planning"]),
  s("Code review", "practice", ["code reviews"]),
  s("Debugging", "practice", ["troubleshooting"]),

  // Tools
  s("Jira", "tool", []),
  s("Postman", "tool", []),
  s("Figma", "tool", []),
];
