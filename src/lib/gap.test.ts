import { describe, expect, it } from "vitest";
import { analyzeGap, findSkills, formKey, tierPosting } from "./gap";

const names = (line: string) => findSkills(line).map((h) => h.skill.name);

describe("findSkills: words that collide", () => {
  it("does not read Java inside JavaScript, or C inside C++ and C#", () => {
    expect(names("JavaScript, C++ and C#")).toEqual(["JavaScript", "C++", "C#"]);
    expect(names("Java, C, C++")).toEqual(["Java", "C", "C++"]);
  });

  it("does not read the C in Series C or Objective-C as the language", () => {
    expect(names("We raised our Series C last year")).toEqual([]);
    expect(names("Objective-C")).toEqual(["Objective-C"]);
  });

  it("reads Go as a language only where it is one", () => {
    expect(names("Go, Rust or Java")).toEqual(["Go", "Rust", "Java"]);
    expect(names("Willing to go above and beyond")).toEqual([]);
    expect(names("Go above and beyond for customers")).toEqual([]);
    expect(names("Golang microservices")).toEqual(["Go", "Microservices"]);
  });

  it("reads R only inside a list", () => {
    expect(names("Python, R, SQL")).toEqual(["Python", "R", "SQL"]);
    expect(names("R&D team")).toEqual([]);
  });

  it("does not read ordinary English as a skill", () => {
    expect(names("You will excel in a fast-paced team")).toEqual([]);
    expect(names("Express your ideas clearly")).toEqual(["Express"]); // the accepted cost of capital-only
    expect(names("Spring 2024 internship")).toEqual([]);
    expect(names("Strong job security")).toEqual([]);
  });

  it("lets the longer name win where names overlap", () => {
    expect(names("React Native and React")).toEqual(["React Native", "React"]);
    expect(names("Google Cloud Platform")).toEqual(["GCP"]);
    expect(names("Ruby on Rails")).toEqual(["Ruby on Rails"]);
  });

  it("reads DSA as both data structures and algorithms", () => {
    expect(names("Strong DSA")).toEqual(["Data structures", "Algorithms"]);
  });

  it("does not read the js in Node.js as JavaScript", () => {
    expect(names("Node.js")).toEqual(["Node.js"]);
  });

  it("treats spaces and hyphens as interchangeable", () => {
    expect(names("object oriented design")).toEqual(["Object-oriented programming"]);
    expect(names("test driven development")).toEqual(["TDD"]);
  });
});

describe("formKey", () => {
  it("folds spelling variants a search would treat as the same", () => {
    expect(formKey("React.js")).toBe(formKey("React"));
    expect(formKey("unit tests")).toBe(formKey("unit testing"));
    expect(formKey("micro-services")).toBe(formKey("microservices"));
    expect(formKey("CI/CD")).toBe(formKey("ci-cd"));
  });

  it("keeps real differences in wording apart", () => {
    expect(formKey("Postgres")).not.toBe(formKey("PostgreSQL"));
    expect(formKey("k8s")).not.toBe(formKey("Kubernetes"));
    expect(formKey("ML")).not.toBe(formKey("machine learning"));
  });
});

describe("tierPosting", () => {
  const tiers = (jd: string) => tierPosting(jd).map((c) => [c.tier, c.text]);

  it("tiers clauses by the posting's own headings", () => {
    const jd = [
      "About Acme",
      "We build developer tools with Rust.",
      "Requirements:",
      "- 3+ years of Python",
      "Nice to have",
      "- Kafka",
      "Benefits",
      "- Health insurance and a Kubernetes-themed hoodie",
    ].join("\n");
    expect(tiers(jd)).toEqual([
      ["mentioned", "We build developer tools with Rust."],
      ["required", "3+ years of Python"],
      ["preferred", "Kafka"],
    ]);
  });

  it("reads About you as requirements, not company context", () => {
    expect(tiers("About you\n- Strong SQL")).toEqual([["required", "Strong SQL"]]);
  });

  it("lets a clause cue override its section", () => {
    const jd = "Requirements\n- Python. Experience with Go is a plus.";
    expect(tiers(jd)).toEqual([
      ["required", "Python."],
      ["preferred", "Experience with Go is a plus."],
    ]);
  });

  it("tiers an inline label for its own line only", () => {
    const jd = "Requirements\nNice to have: Kafka, Redis\n- Docker";
    expect(tiers(jd)).toEqual([
      ["preferred", "Kafka, Redis"],
      ["required", "Docker"],
    ]);
  });

  it("does not mistake a long bullet for a heading", () => {
    const jd = "Requirements\n- Nice to have experience with large Kafka clusters\n- Docker";
    // The first bullet is preferred by its cue; Docker stays required.
    expect(tiers(jd).map(([tier]) => tier)).toEqual(["preferred", "required"]);
  });
});

describe("analyzeGap: what a search would find", () => {
  it("counts the posting's word inside a longer CV phrase as covered", () => {
    const r = analyzeGap("Built REST APIs", "Requirements\n- REST");
    expect(r.terms[0]).toMatchObject({ name: "REST APIs", status: "covered" });
  });

  it("does not count it the other way round", () => {
    const r = analyzeGap("Go, Rust", "Requirements\n- Golang");
    expect(r.terms[0]).toMatchObject({ name: "Go", status: "worded-differently" });
  });

  it("keeps a hyphenated standard as one unrecognized term", () => {
    const r = analyzeGap("Python", "Requirements\n- PCI-DSS compliance");
    expect(r.otherTerms).toEqual([{ term: "PCI-DSS", count: 1, tier: "required" }]);
  });
});

describe("analyzeGap", () => {
  const cv = [
    "SKILLS",
    "Languages: Python, TypeScript, SQL",
    "Infra: Docker, k8s, GCP, Postgres",
    "EXPERIENCE",
    "• Built React.js dashboards backed by a Node.js API",
    "• Wrote unit tests for every service; trained ML ranking models",
    "• Kept the SOX audit trail intact",
  ].join("\n");

  const jd = [
    "Requirements",
    "- Python and SQL",
    "- PostgreSQL in production",
    "- Kubernetes and AWS",
    "- React and unit testing",
    "- Machine learning fundamentals",
    "- Experience with LangSmith and SOX controls",
    "Preferred",
    "- Kafka",
    "- Go",
  ].join("\n");

  const report = analyzeGap(cv, jd);
  const byName = new Map(report.terms.map((t) => [t.name, t]));

  it("counts spelling variants as covered", () => {
    expect(byName.get("React")?.status).toBe("covered");
    expect(byName.get("Unit testing")?.status).toBe("covered");
    expect(byName.get("Python")?.status).toBe("covered");
  });

  it("flags the skill held under a different name", () => {
    const pg = byName.get("PostgreSQL")!;
    expect(pg.status).toBe("worded-differently");
    expect(pg.jdForms).toEqual(["PostgreSQL"]);
    expect(pg.cvForms).toEqual(["Postgres"]);
    expect(pg.evidence).toBe("Infra: Docker, k8s, GCP, Postgres");

    expect(byName.get("Kubernetes")?.status).toBe("worded-differently");
    expect(byName.get("Machine learning")?.status).toBe("worded-differently");
  });

  it("names the substitute the CV does have", () => {
    const aws = byName.get("AWS")!;
    expect(aws.status).toBe("missing");
    expect(aws.related).toEqual(["GCP"]);
    expect(byName.get("Kafka")?.related).toEqual([]);
  });

  it("orders missing requirements first", () => {
    expect(report.terms[0]).toMatchObject({ name: "AWS", tier: "required", status: "missing" });
    const preferred = report.terms.filter((t) => t.tier === "preferred").map((t) => t.name);
    expect(preferred).toEqual(["Go", "Kafka"]);
  });

  it("summarizes by tier, separating present from exact", () => {
    expect(report.summary.required).toEqual({ total: 8, present: 7, exact: 4 });
    expect(report.summary.preferred).toEqual({ total: 2, present: 0, exact: 0 });
  });

  it("surfaces unrecognized terms the CV lacks, once each, and skips ones it has", () => {
    expect(report.otherTerms).toEqual([{ term: "LangSmith", count: 1, tier: "required" }]);
  });
});
