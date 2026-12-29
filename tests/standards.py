"""Tests for check-standards.mjs, gate.mjs and scope.mjs. Run: python tests/standards.py"""
import json, shutil, subprocess, tempfile, sys
from pathlib import Path

S = Path(__file__).resolve().parents[1] / "plugins" / "negoptim-codex-standards" / "scripts"
H = "/**\n * @author ULiT\n * @date 07-12-2026\n * @description t\n**/\n"
D = "force-app/main/default/"

def cls(body, name="XController"):
    return D + f"classes/{name}.cls", H + f"public with sharing class {name} {{\n{body}\n}}\n"

# (decision id expected, path, content)
BAD = [
    ("apx-label", *cls("String s = System.Label.LBL_A;")),
    ("sq-sec", *cls("List<Account> a = [SELECT Id FROM Account];")),
    ("dml-style", *cls("public void save(List<Account> rows) {\n insert rows;\n }")),
    ("apx-batch", *cls("public void run() { Database.executeBatch(new B()); }")),
    ("apx-restin", D + "classes/Api.cls", H + "@RestResource(urlMapping='/a')\nglobal with sharing class Api {}\n"),
    ("sq-config", *cls("Object o = Foo__mdt.getInstance('a');")),
    ("sq-search", *cls("Object o = [FIND 'a' IN ALL FIELDS];")),
    ("apx-trigger", D + "triggers/AccountTrigger.trigger", H + "trigger AccountTrigger on Account (before insert) {}\n"),
    ("lwj-async", D + "lwc/a/a.js", "async load() {\n}\n"),
    ("lwj-event", D + "lwc/a/a.js", "new CustomEvent('x', { bubbles: true });\n"),
    ("lwh-cond", D + "lwc/a/a.html", "<template><template if:true={x}></template></template>\n"),
    ("lwh-text", D + "lwc/a/a.html", "<template><p>Hello world</p></template>\n"),
    ("vfa-aura", D + "aura/a/a.cmp", "<aura:component/>\n"),
    ("fld-name", D + "objects/Foo__c/fields/Bad_Name__c.field-meta.xml", "<CustomField><description>d</description></CustomField>\n"),
    ("cfg-label", D + "labels/CustomLabels.labels-meta.xml", "<fullName>Title</fullName>\n"),
    ("flw-name", D + "flows/MyFlow.flow-meta.xml", "<description>d</description><processType>Flow</processType>\n"),
    ("apx-limits", *cls("""public void f(List<Id> ids) {
 for (Id item : ids) {
 List<Account> a = [SELECT Id FROM Account WHERE Id = :item WITH USER_MODE];
 }
 }""")),
    ("apx-limits", *cls("""public void f(List<Account> rows) {
 for (Account item : rows) {
 Database.update(item);
 }
 }""")),
    ("apx-names", *cls("""public void f(List<Account> rows) {
 for (Account rec : rows) { }
 }""")),
    ("apx-dec", *cls("Double d = 1.5;")),
    ("as-sched", *cls("public void f() { System.schedule('Job', '0 0 1 * * ?', new S()); }")),
    ("dml-partial", *cls("""public void f(List<Account> rows) {
 Database.update(rows, false);
 }""")),
    ("trg-hname", D + "classes/Trg_Account_Handler.cls", H + """public with sharing class Trg_Account_Handler {
 public static void OnBeforeInsert(List<Account> rows) {}
}
"""),
    ("sq-sec", *cls("List<Foo__c> a = [SELECT Id FROM Foo__c WITH SYSTEM_MODE];")),
    ("fld-label", D + "objects/Foo__c/fields/GrossPrice__c.field-meta.xml", "<CustomField><description>d</description><label>Gross price</label></CustomField>\n"),
]
GOOD = [cls("""public static List<Account> getAccounts(Set<Id> idSet) {
 List<Account> accountList = new List<Account>();
 try {
 accountList = [SELECT Id FROM Account WHERE Id IN :idSet WITH USER_MODE];
 } catch (QueryException qe) {
 NegoptimHelper.getInaccessibleFields(qe);
 }
 for (Account item : accountList) {
 item.Name = item.Name;
 }
 if (NegoptimHelper.checkFLS(AccessType.UPDATABLE, accountList)) {
 List<Database.SaveResult> results = Database.update(accountList, false, AccessLevel.USER_MODE);
 }
 return accountList;
 }"""),
        (D + "objects/Foo__c/fields/GrossPrice__c.field-meta.xml", "<CustomField><description>d</description><label>Gross Price per Unit</label></CustomField>\n"),
        (D + "lwc/a/a.html", "<template><p>{labels.LBL_A}</p></template>\n")]

failures = []
def check(name, ok):
    print(("PASS " if ok else "FAIL ") + name)
    if not ok: failures.append(name)

def project(files, commit=False):
    """A git repository with the files. commit=True commits them first (existing code); otherwise they are new."""
    d = Path(tempfile.mkdtemp())
    (d / "sfdx-project.json").write_text('{"packageDirectories":[{"path":"force-app"}]}')
    (d / "force-app").mkdir()
    for path, text in files:
        p = d / path; p.parent.mkdir(parents=True, exist_ok=True); p.write_text(text, newline="\n")
    git(d, "init", "-q", "-b", "main"); git(d, "config", "user.email", "t@t.t"); git(d, "config", "user.name", "t")
    if commit:
        git(d, "add", "-A"); git(d, "commit", "-q", "-m", "existing code")
    return d

def git(d, *args):
    return subprocess.run(["git", *args], cwd=d, capture_output=True, text=True)

def run(d, *extra):
    return subprocess.run(["node", str(S / "check-standards.mjs"), "--root", str(d), *extra, str(d / "force-app")], capture_output=True, text=True, encoding="utf-8")


import re as _re, os, atexit
PLUGIN=S.parent
rd=lambda p:(PLUGIN / "skills" / p).read_text(encoding="utf8")
tmp=tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
tempfile.tempdir=tmp.name
atexit.register(tmp.cleanup)
deploy={}
def gate(d, mode, payload):
    if mode=='pre':
        code=f'''import {{beforeDeploy}} from "{(S/'deploy-review.mjs').as_uri()}";
import {{prepareStyles}} from "{(S/'finish.mjs').as_uri()}";
import {{readConfig}} from "{(S/'project.mjs').as_uri()}";
try {{prepareStyles(process.cwd());beforeDeploy(process.cwd(),'test',{{...readConfig(process.cwd()),aiReview:'off'}})}}
catch(e){{console.error(e.message);process.exit(2)}}'''
        return subprocess.run(['node','--input-type=module','-e',code],cwd=d,capture_output=True,text=True,encoding='utf8')
    if mode=="post":
        payload={"tool_name":"apply_patch","tool_input":{"command":"*** Begin Patch\n*** Update File: "+payload["tool_input"]["file_path"]+"\n*** End Patch"}}
    obj=dict(cwd=str(d),session_id=payload.pop("session_id","test"),hook_event_name={"stop":"Stop","start":"SessionStart","post":"PostToolUse"}[mode],**payload)
    r=subprocess.run(["node",str(S/"gate.mjs")],input=json.dumps(obj),capture_output=True,text=True,encoding="utf8")
    assert not r.returncode and "negOptim Codex: " not in r.stdout, (r.stdout,r.stderr)
    return r
for rule, path, text in BAD:
    r = run(project([(path, text)]))
    check(f"detects {rule}", r.returncode == 1 and f"[{rule}]" in r.stdout)
r = run(project(GOOD)); check("clean code passes", r.returncode == 0)
if r.returncode: print(r.stdout)

bad = cls("String s = System.Label.LBL_A;")
d = project([bad])
run(d, "--update-baseline")
check("baseline hides old finding", run(d).returncode == 0)
(d / bad[0]).write_text(bad[1].replace("String s = System.Label.LBL_A;", "String s = System.Label.LBL_A;\nString s = System.Label.LBL_A;"))
check("new copy of old violation fails", run(d).returncode == 1)

d = project([bad]); ex = d / ".negoptim-codex-exceptions.json"
ex.write_text(json.dumps([{"id": "apx-label", "file": bad[0], "reason": "r"}]))
check("unapproved exception does not suppress", run(d).returncode == 1)
ex.write_text(json.dumps([{"id": "apx-label", "file": bad[0], "reason": "r", "approvedBy": "lead"}]))
check("approved exception suppresses", run(d).returncode == 0)
# ---- session scope: only code changed in this session is checked ----
LEGACY_OLD = cls("public void old() {\n String a = System.Label.LBL_OLD;\n}", name="Legacy")[1]
LEGACY_NEW = cls("public void old() {\n String a = System.Label.LBL_OLD;\n}\n public void added() {\n String b = System.Label.LBL_NEW;\n}", name="Legacy")[1]

def session_repo(files):
    d = project(files, commit=True)
    (d / ".negoptim-codex-standards.json").write_text('{"enforcement": "block", "aiReview": "off"}')
    return d
# ---- per-rule switches set by the Tech Lead in .negoptim-codex-standards.json ----
def switched(rules, files=None, extra=()):
    d = project(files or [bad])
    (d / ".negoptim-codex-standards.json").write_text(json.dumps({"aiReview": "off", "rules": rules}))
    return d, run(d, *extra)

d, r = switched({"apx-label": "off"})
check("rule switched off is not reported", r.returncode == 0 and "[apx-label]" not in r.stdout and "1 switched off" in r.stdout)
d, r = switched({"apx-label": "warn"})
check("rule set to warn is reported but does not block", r.returncode == 0 and "WARN [apx-label]" in r.stdout)
OLD_API = (D + "classes/XController.cls-meta.xml", "<ApexClass><apiVersion>60.0</apiVersion></ApexClass>\n")
d, r = switched({}, [OLD_API])
check("cfg-api is a warning by default", r.returncode == 0 and "WARN [cfg-api]" in r.stdout)
d, r = switched({"cfg-api": "error"}, [OLD_API])
check("rule set to error blocks a warning rule", r.returncode == 1 and "ERROR [cfg-api]" in r.stdout)
d, r = switched({"apx-label": "disabled"})
check("invalid switch value fails closed", r.returncode == 2 and "not valid" in r.stdout)
d, r = switched({"apx-lable": "off"})
check("misspelt rule id is named and the rule still blocks", r.returncode == 1 and 'NOTE "rules"' in r.stdout and "apx-lable" in r.stdout)
d, r = switched({"apx-label": "off"})
other = Path(tempfile.mkdtemp()) / "base.json"; other.write_text('{"rules": {}}')
check("--config overrides the project's switches (CI uses the target branch's copy)", run(d, "--config", str(other)).returncode == 1)
d = project([bad]); (d / ".negoptim-codex-standards.json").write_text("{broken")
check("broken settings file fails closed", run(d).returncode == 2)
# ---- CI: only the pull request's changed lines are checked (--diff <target branch>) ----
def pr_repo():
    """main has a legacy class with a violation and an LWC bundle without properties.js; the PR branch is 'feature'"""
    d = project([cls("public void old() {\n String a = System.Label.LBL_OLD;\n}", name="Legacy"),
                 (D + "lwc/oldCmp/oldCmp.js", "export default class A {}\n")], commit=True)
    git(d, "checkout", "-q", "-b", "feature")
    return d

def commit(d, msg="pr"):
    git(d, "add", "-A"); git(d, "commit", "-q", "-m", msg)

d = pr_repo()
check("--diff: no changes, legacy violations not reported", run(d, "--diff", "main").returncode == 0)
(d / D / "classes" / "Legacy.cls").write_text(LEGACY_NEW.replace("LBL_NEW", "LBL_PR")); commit(d)
r = run(d, "--diff", "main")
check("--diff: a new line with a violation is reported, the legacy line is not",
      r.returncode == 1 and r.stdout.count("[apx-label]") == 1 and "Legacy.cls:11 " in r.stdout and "1 outside the changed lines" in r.stdout)
d = pr_repo(); (d / D / "classes" / "Legacy.cls").write_text(LEGACY_OLD.replace("public void old() {", "public void old() { // tidy")); commit(d)
check("--diff: a clean edit to a legacy file passes without a baseline", run(d, "--diff", "main").returncode == 0)
d = pr_repo(); git(d, "mv", D + "classes/Legacy.cls", D + "classes/Legacy2.cls"); commit(d)
check("--diff: a renamed file with no edits is not reported", run(d, "--diff", "main").returncode == 0)
d = pr_repo(); (d / D / "classes" / "Fresh.cls").write_text(cls("String s = System.Label.LBL_A;", name="Fresh")[1]); commit(d)
r = run(d, "--diff", "main")
check("--diff: a new file is checked whole", r.returncode == 1 and "Fresh.cls" in r.stdout and "Legacy" not in r.stdout)
d = pr_repo(); (d / D / "lwc" / "oldCmp" / "oldCmp.js").write_text("export default class A {\n}\n")
(d / D / "lwc" / "newCmp").mkdir(); (d / D / "lwc" / "newCmp" / "newCmp.js").write_text("export default class B {}\n"); commit(d)
r = run(d, "--diff", "main")
check("--diff: component-level finding only for a new bundle", "newCmp" in r.stdout and "oldCmp" not in r.stdout)
d = pr_repo(); (d / D / "classes" / "Fresh.cls").write_text(cls("String s = System.Label.LBL_A;", name="Fresh")[1])
check("--diff: uncommitted work is not part of the pull request", run(d, "--diff", "main").returncode == 0)
check("--diff: an unknown target branch fails closed", run(d, "--diff", "origin/nope").returncode == 2)
d = pr_repo(); (d / D / "classes" / "Fresh.cls").write_text(cls("String s = System.Label.LBL_A;", name="Fresh")[1]); commit(d)
(d / ".negoptim-codex-standards.json").write_text('{"rules": {"apx-label": "off"}}')
check("--diff with switches: switched-off rule not reported", run(d, "--diff", "main").returncode == 0)

# ==== v1.12.0: Apex structure rules on the syntax tree ====
def apex(body, name="XController", pre=""):
    d = project([(D + f"classes/{name}.cls", H + pre + f"public with sharing class {name} {{\n{body}\n}}\n")])
    return run(d)
def has(r, level, rid): return f"{level} [{rid}]" in r.stdout
Q = "List<Account> a = [SELECT Id FROM Account WHERE Id = :item WITH USER_MODE];"
loop = lambda inner: f"public void f(List<Id> ids) {{\n for (Id item : ids) {{\n {inner}\n }}\n }}\n"
check("tree: lower-case double", has(apex("public void f() { double d; }"), "ERROR", "apx-dec"))
check("tree: DisplayType.Double value is not the type", "apx-dec" not in apex("public void f() { Object o = DisplayType.Double; }").stdout)
check("tree: Double in a string is ignored", "apx-dec" not in apex("public void f() { String s = 'Double'; }").stdout)
check("tree: spaced System.Database.executeBatch", has(apex("public void f() { System.Database . executeBatch(null); }"), "ERROR", "apx-batch"))
check("tree: executeBatch allowed in test classes", "apx-batch" not in apex("static void f() { Database.executeBatch(null); }", name="XTest", pre="@IsTest\n").stdout)
r = apex(loop(Q)); check("tree: query in a loop is an error", has(r, "ERROR", "apx-limits") and r.returncode == 1)
r = apex(loop("g(item);") + f"void g(Id item) {{ {Q} }}")
check("tree: query through a helper warns and does not block by itself", has(r, "WARN", "apx-limits") and not has(r, "ERROR", "apx-limits"))
check("tree: two helpers deep, this. call", has(apex(loop("this.g(item);") + f"void g(Id i) {{ h(i); }}\nvoid h(Id item) {{ {Q} }}"), "WARN", "apx-limits"))
check("tree: helper without data access is fine", "apx-limits" not in apex(loop("g(item);") + "void g(Id i) { }").stdout)
check("tree: for over a query is not a query in the body", "apx-limits" not in apex("public void f() { for (Account item : [SELECT Id FROM Account WITH USER_MODE]) { } }").stdout)
check("tree: unparsable file falls back to the text patterns", has(apex("public void f() { Double d = ; }"), "ERROR", "apx-dec"))
alone = Path(tempfile.mkdtemp()) / "check-standards.mjs"; alone.write_text((S / "check-standards.mjs").read_text(encoding="utf-8"), encoding="utf-8")
d = project([cls("public void f() { Double d; }")])
r = subprocess.run(["node", str(alone), "--root", str(d), str(d / "force-app")], capture_output=True, text=True, encoding="utf-8")
# ==== v1.13.0: undecided syntax is logged, never blocked ====
RUNAS = "public static void f(User u) {\n System.runAs(u) {\n }\n }"
SITE = "public static String g() {\n return Site.getBaseUrl();\n }"
def known_repo(files, known=None, extra=None):
    d = session_repo(files)
    (d / ".negoptim-codex-known-syntax.json").write_text(json.dumps({"known": known or []}))
    if extra: (d / ".negoptim-codex-standards.json").write_text(json.dumps({"aiReview": "off", **extra}))
    return d
def md(d): return (d / "negoptim-codex-review" / "undecided.md").read_text(encoding="utf-8") if (d / "negoptim-codex-review" / "undecided.md").exists() else ""

# the checker: INFO lines, only with the known-syntax file, and they never fail the check
d = project([cls(RUNAS, name="RunHelper")]); (d / ".negoptim-codex-known-syntax.json").write_text('{"known": []}')
r = run(d)
check("undecided: a construct nobody decided is reported as INFO", "INFO [undecided]" in r.stdout and "System.runAs" in r.stdout and r.returncode == 0)
check("undecided: the summary counts it", "1 undecided" in r.stdout)
(d / ".negoptim-codex-known-syntax.json").write_text('{"known": ["System.runAs"]}')
check("undecided: a name in the known list is not reported", "undecided" not in run(d).stdout.replace("0 undecided", ""))
d = project([cls(RUNAS, name="RunHelper")])
check("undecided: without the known-syntax file nothing is reported", "INFO" not in run(d).stdout)
d = project([cls(SITE, name="SiteHelper")]); (d / ".negoptim-codex-known-syntax.json").write_text('{"known": []}')
check("undecided: a platform class is reported", "Site (class)" in run(d).stdout)
(d / ".negoptim-codex-standards.json").write_text('{"undecidedSyntax": "off"}')
check('undecided: "undecidedSyntax": "off" silences it', "INFO" not in run(d).stdout)
d = project([cls("public static String h() {\n return RunHelper.class.getName();\n }", name="Other"), cls(RUNAS, name="RunHelper")]); (d / ".negoptim-codex-known-syntax.json").write_text('{"known": []}')
check("undecided: a project class literal and project classes are not reported", "RunHelper (" not in run(d).stdout and "Other (" not in run(d).stdout)

# ==== Tech Lead review of 2026-12-16 (skill application review.txt) ====
def lwc(files):
    return run(project([(D + f"lwc/invoiceManager/{n}", t) for n, t in files]))
def test_cls(body, decl="@isTest\nprivate class XTest {"):
    return run(project([(D + "classes/XTest.cls", H + f"{decl}\n{body}\n}}\n")]))
TRY = "try {{\n {q}\n }} catch (QueryException qe) {{\n NegoptimHelper.getInaccessibleFields(qe);\n }}"
DQ = "List<SObject> a = Database.query(q, AccessLevel.USER_MODE);"
# note 1: another class's inner exception
check("note 1: throwing Datatable.WrongSObjectFieldException is reported", has(apex("public void f() { throw new Datatable.WrongSObjectFieldException('x'); }"), "ERROR", "apx-itype"))
check("note 1: own exception, AuraHandledException and System exceptions are fine", "apx-itype" not in apex("public void f() { throw new XController.XControllerException('x'); }\n public void g() { throw new AuraHandledException(Label.MSG_A); }\n public void h() { throw new System.CalloutException('x'); }").stdout)
# notes 2 and 6: isEmpty() approved, size() comparisons not
r = apex("public void f(List<Account> rows) { if (rows != null && !rows.isEmpty()) { } }")
check("note 6: isEmpty() is no longer reported", "apx-null" not in r.stdout)
check("note 6: size() > 0 is an error", has(apex("public void f(List<Account> rows) { if (rows.size() > 0) { } }"), "ERROR", "apx-null"))
check("note 6: size() == 0 is an error", has(apex("public void f(List<Account> rows) { if (rows.size() == 0) { } }"), "ERROR", "apx-null"))
check("note 6: size() > 1 or == 10 is not a null check", "apx-null" not in apex("public void f(List<Account> rows) { if (rows.size() > 1 || rows.size() == 10) { } }").stdout)
# new rule: constructors first, together
check("ctor: a method before a constructor is reported", has(apex("public void f() { }\n public XController() { }"), "ERROR", "apx-ctor"))
check("ctor: a method between two constructors is reported", has(apex("public XController() { }\n public void f() { }\n public XController(Integer i) { }"), "ERROR", "apx-ctor"))
check("ctor: properties, then constructors, then methods passes", "apx-ctor" not in apex("private Integer year;\n public XController() { }\n public XController(Integer i) { }\n public void f() { }").stdout)
check("ctor: an inner wrapper class has its own order", "apx-ctor" not in apex("public void f() { }\n public class RowWrapper {\n public String name;\n public RowWrapper(String n) { this.name = n; }\n }").stdout)
# notes 3, 4, 5, 7: test classes
GOODT = "/**\n * case 1: the invoice is validated\n **/\n @isTest\n static void case1_validateInvoice() {\n insert new Account(Name = 'a');\n }"
r = test_cls(GOODT)
check("tests: @isTest private class with a described case1_ method passes", r.returncode == 0 and not any(x in r.stdout for x in ("apx-tcls", "apx-testm", "apx-share", "apx-mname")))
check("note 3: a public test class is reported", has(test_cls(GOODT, "@isTest\npublic class XTest {"), "ERROR", "apx-tcls"))
check("note 4: a sharing keyword on a test class is reported", has(test_cls(GOODT, "@isTest\nprivate with sharing class XTest {"), "ERROR", "apx-share"))
check("note 4: no 'must declare sharing' error on a test class", "must declare" not in test_cls(GOODT).stdout)
r = test_cls("/** d **/\n @isTest\n static void testValidateInvoice() { }")
check("note 5: a test method not named case<N>_<camelCase> is reported", has(r, "ERROR", "apx-testm") and "case<N>_" in r.stdout)
check("note 5: a legacy testMethod is reported", has(test_cls("/** d **/\n static testMethod void validate() { }"), "ERROR", "apx-testm"))
r = test_cls("@isTest\n static void case1_validateInvoice() { }")
check("note 7: a test method without a description above it is reported", has(r, "ERROR", "apx-testm") and "right above" in r.stdout)
check("note 7: a // comment is not a description", "right above" in test_cls("// d\n @isTest\n static void case1_validateInvoice() { }").stdout)
# note 10: USER_MODE queries in try/catch (QueryException)
check("note 10: USER_MODE query outside try is reported", has(apex("public void f() { List<Account> a = [SELECT Id FROM Account WITH USER_MODE]; }"), "ERROR", "sq-sec"))
check("note 10: inside try/catch (QueryException) passes", "sq-sec" not in apex("public void f() {\n " + TRY.format(q="List<Account> a = [SELECT Id FROM Account WITH USER_MODE];") + "\n }").stdout)
check("note 10: a try that only catches Exception is reported", has(apex("public void f() { try { List<Account> a = [SELECT Id FROM Account WITH USER_MODE]; } catch (Exception e) { throw e; } }"), "ERROR", "sq-sec"))
check("note 10: a query in the catch block is reported", has(apex("public void f() { try { } catch (QueryException qe) { List<Account> a = [SELECT Id FROM Account WITH USER_MODE]; } }"), "ERROR", "sq-sec"))
check("note 10: dynamic USER_MODE query outside try is reported", has(apex("public void f(String q) { " + DQ + " }"), "ERROR", "sq-sec"))
check("note 10: dynamic query inside try/catch passes", "sq-sec" not in apex("public void f(String q) {\n " + TRY.format(q=DQ) + "\n }").stdout)
check("note 10: SYSTEM_MODE query on a system object is not asked for a try", "sq-sec" not in apex("public void f() { List<User> a = [SELECT Id FROM User WITH SYSTEM_MODE]; }").stdout)
check("note 10: test classes are exempt", "inside try" not in test_cls(GOODT.replace("insert new Account(Name = 'a');", "List<Account> a = [SELECT Id FROM Account WITH USER_MODE];")).stdout)
# note 11: checkFLS before insert/update/upsert
UPD = "Database.update(rows, true, AccessLevel.USER_MODE);"
HELPER = (D + "classes/NegoptimHelper.cls", H + "public with sharing class NegoptimHelper {\n public static Boolean checkFLS(System.AccessType accessType, List<SObject> records) { return true; }\n}\n")
def apex_fls(body):
    return run(project([HELPER, (D + "classes/XController.cls", H + f"public with sharing class XController {{\n{body}\n}}\n")]))
check("note 11: Database.update without checkFLS is reported", has(apex_fls("public void f(List<Account> rows) { " + UPD + " }"), "ERROR", "apx-crud"))
check("note 11: inside if (checkFLS) passes", "apx-crud" not in apex_fls("public void f(List<Account> rows) { if (NegoptimHelper.checkFLS(AccessType.UPDATABLE, rows)) { " + UPD + " } }").stdout)
check("note 11: an earlier checkFLS guard passes", "apx-crud" not in apex_fls("public void f(List<Account> rows) {\n if (!NegoptimHelper.checkFLS(AccessType.UPDATABLE, rows)) { return; }\n " + UPD + "\n }").stdout)
check("note 11: insert and upsert are checked too", has(apex_fls("public void f(List<Account> rows) { Database.insert(rows, true, AccessLevel.USER_MODE); }"), "ERROR", "apx-crud") and has(apex_fls("public void f(List<Account> rows) { Database.upsert(rows, Account.Id, true, AccessLevel.USER_MODE); }"), "ERROR", "apx-crud"))
check("note 11: delete, SYSTEM_MODE and test classes are not asked for checkFLS", "apx-crud" not in apex("public void f(List<Account> rows, List<User> users) { Database.delete(rows, true, AccessLevel.USER_MODE); Database.update(users, true, AccessLevel.SYSTEM_MODE); }").stdout
      and "apx-crud" not in test_cls(GOODT.replace("insert new Account(Name = 'a');", UPD)).stdout)
check("note 11: a checkFLS in another method does not count", has(apex_fls("public void g(List<Account> rows) { NegoptimHelper.checkFLS(AccessType.UPDATABLE, rows); }\n public void f(List<Account> rows) { " + UPD + " }"), "ERROR", "apx-crud"))
# note 8: window.open
check("note 8: window.open is reported", has(lwc([("invoiceManager.js", "export default class A {\n    handlePreview() {\n        window.open('/apex/x');\n    }\n}\n")]), "ERROR", "lwj-global"))
# note 12: packaged schema imports
PROPS_BAD = "import nTemplate__Template__c_OBJECT from '@salesforce/schema/nTemplate__Template__c';\nimport nTemplate__SendEmailWhenPrinting__c from '@salesforce/schema/nTemplate__Template__c.nTemplate__SendEmailWhenPrinting__c';\n"
PROPS_OK = "import Template_OBJECT from '@salesforce/schema/nTemplate__Template__c';\nimport SendEmailWhenPrinting__c from '@salesforce/schema/nTemplate__Template__c.nTemplate__SendEmailWhenPrinting__c';\nimport FiscalYear__c from '@salesforce/schema/Invoice__c.FiscalYear__c';\nimport Invoice_OBJECT from '@salesforce/schema/Invoice__c';\n"
r = lwc([("properties.js", PROPS_BAD)])
check("note 12: package prefix in import names is reported (object and field)", r.stdout.count("leave the package prefix out") == 2)
check("note 12: prefix-free and unpackaged import names pass", "package prefix" not in lwc([("properties.js", PROPS_OK)]).stdout)
# note 13: getters right before the first @wire
G = "    get isEmptyList() {\n        return this.rows.length === 0;\n    }\n"
W = "    @wire(getRecord, { recordId: '$recordId', fields: [] })\n    getInvoiceRecord({ data, error }) {\n    }\n"
M = "    handleClick() {\n    }\n"
js = lambda body: [("invoiceManager.js", "export default class A {\n    rows = [];\n" + body + "}\n")]
check("note 13: getters right before the first @wire pass", "lwc-getters" not in lwc(js(G + G.replace("isEmptyList", "hasRows") + W + M)).stdout)
check("note 13: a getter after the first @wire is reported", has(lwc(js(W + G)), "ERROR", "lwc-getters"))
check("note 13: a method between the getters and the @wire is reported", has(lwc(js(G + M + W)), "ERROR", "lwc-getters"))
check("note 13: no @wire, no getter rule", "lwc-getters" not in lwc(js(M + G)).stdout)
# note 14: negOptim loader
check("note 14: lightning-spinner is reported", has(lwc([("invoiceManager.html", "<template><lightning-spinner lwc:if={isLoading}></lightning-spinner></template>\n")]), "ERROR", "lwc-loading"))

# ==== Testing and CSS & SLDS decisions (snapshot 2026-12-17) ====
TB = lambda code: "/**\n * case 1: the invoice is validated\n **/\n @isTest\n static void case1_validateInvoice() {\n " + code + "\n }"
check("testing: Assert class passes", not any(x in test_cls(TB("Assert.areEqual(1, 1, 'one'); Assert.isTrue(true, 'ok');")).stdout for x in ("apx-assert", "ERROR")))
check("testing: System.assertEquals is reported", has(test_cls(TB("System.assertEquals(1, 1);")), "ERROR", "apx-assert"))
check("testing: System.assert is reported", has(test_cls(TB("System.assert(true);")), "ERROR", "apx-assert"))
check("testing: SeeAllData=true is reported", has(test_cls(TB(""), "@isTest(SeeAllData=true)\nprivate class XTest {"), "ERROR", "apx-tcov"))
check("testing: Test.getEventBus().deliver() is reported", has(test_cls(TB("Test.getEventBus().deliver();")), "ERROR", "tst-async"))
check("testing: Test.createStub is reported", has(test_cls(TB("Object s = Test.createStub(XController.class, null);")), "ERROR", "apx-calltest"))
check("testing: startTest/stopTest, HttpCalloutMock and Test.isRunningTest pass", "ERROR" not in test_cls(TB("Test.setMock(HttpCalloutMock.class, new XMock());\n Test.startTest();\n Test.stopTest();")).stdout)
CSSF = lambda css: lwc([("invoiceManager.css", css)])
check("css: the negOptim loader CSS passes", "ERROR" not in CSSF((S.parent / "skills" / "negoptim-codex-lwc" / "assets" / "negoptimLoader.css").read_text(encoding="utf-8")).stdout)
check("css: kebab-case, :host, custom properties, px/%/rem, slds_ overrides and @media pass", "ERROR" not in CSSF(":host { --row-height: 40px; }\n.header-row .slds-size_1-of-2 { width: 50%; font-size: 0.875rem; }\n@media (min-width: 768px) { .header-row { padding: 4px; } }\n").stdout)
check("css: a camelCase class is reported", has(CSSF(".headerRow { padding: 4px; }\n"), "ERROR", "css-class"))
check("css: a snake_case class inside @media is reported", has(CSSF("@media (max-width: 768px) { .header_row { padding: 4px; } }\n"), "ERROR", "css-class"))
check("css: a class in a comment is not reported", "css-class" not in CSSF("/* .headerRow */\n.header-row { padding: 4px; }\n").stdout)
check("css: em is reported, rem is not", has(CSSF(".a { margin: 1.5em; }\n"), "ERROR", "css-unit") and "css-unit" not in CSSF(".a { margin: 1.5rem; }\n").stdout)
check("css: a double-dash SLDS modifier is reported in CSS and HTML", has(CSSF(".slds-button--brand { color: red; }\n"), "ERROR", "slds-mod") and has(lwc([("invoiceManager.html", '<template><button class="slds-button slds-button--neutral"></button></template>\n')]), "ERROR", "slds-mod"))
check("css: --slds-* hooks are not double-dash modifiers", "slds-mod" not in CSSF(":host { --slds-c-button-brand-color-background: #fff; color: var(--slds-g-color-on-surface-2, #181818); }\n").stdout)
check("css: Font Awesome is reported", has(lwc([("invoiceManager.html", '<template><i class="fa fa-check"></i></template>\n')]), "ERROR", "slds-icons"))
def hook_run(script, d, tool, path, mode=None, session="u1", content="", transcript=None):
    payload = {"cwd": str(d), "session_id": session, "tool_name": tool, "tool_input": {"file_path": str(d / path), "content": content}}
    if transcript: payload["transcript_path"] = str(transcript)
    out = subprocess.run(["node", str(PLUGIN / "scripts" / script)] + ([mode] if mode else []), input=json.dumps(payload), capture_output=True, text=True, encoding="utf-8").stdout
    return json.loads(out)["hookSpecificOutput"]["additionalContext"] if out else ""
KITDIR = PLUGIN / "skills" / "negoptim-codex-lwc" / "assets" / "uiKit"
def lwc_repo(css, html, js="import { LightningElement } from 'lwc';\nexport default class NewScreen extends LightningElement {}\n", name="newScreen"):
    d = session_repo([cls("", name="Legacy")]); gate(d, "start", {})
    b = d / D / "lwc" / name; b.mkdir(parents=True)
    for ext, text in (("css", css), ("html", html), ("js", js)): (b / f"{name}.{ext}").write_text(text, encoding="utf-8", newline="\n")
    return d
PARTS = ["negoptimUiBase", "negoptimUiTable", "negoptimUiForm", "negoptimUiBox"]
KIT_CSS = "".join(f"@import 'c/{p}';\n" for p in PARTS)
KIT_ALL = lambda: "".join((KITDIR / p / f"{p}.css").read_text(encoding="utf-8") for p in PARTS)
d = lwc_repo(KIT_CSS, '<template>\n    <table class="slds-table ui-table"><thead><tr><th class="ui-group"></th></tr></thead></table>\n</template>\n', "import { LightningElement } from 'lwc';\nimport { formatQuantity } from 'c/negoptimUiHelper';\nexport default class NewScreen extends LightningElement {}\n")
c = hook_run("ui-kit.mjs", d, "Write", D + "lwc/newScreen/newScreen.css")
KU = d / D / "lwc" / "negoptimUiTable" / "negoptimUiTable.css"
check("ui-kit: the CSS module is added on the first import", KU.exists() and KU.read_bytes() == (KITDIR / "negoptimUiTable" / "negoptimUiTable.css").read_bytes() and (KU.parent / "negoptimUiTable.js-meta.xml").exists() and "package.xml" in c)
check("ui-kit: only the imported module is added", not (d / D / "lwc" / "negoptimUiHelper").exists())
hook_run("ui-kit.mjs", d, "Write", D + "lwc/newScreen/newScreen.js")
check("ui-kit: the helper module is added on its first import", (d / D / "lwc" / "negoptimUiHelper" / "negoptimUiHelper.js").exists())
KU.write_text("/* team version */\n"); c = hook_run("ui-kit.mjs", d, "Write", D + "lwc/newScreen/newScreen.css")
check("ui-kit: an existing module is never changed", KU.read_text() == "/* team version */\n" and c == "")
shutil.copy2(KITDIR / "negoptimUiTable" / "negoptimUiTable.css", KU)
r = run(d)
check("ui-kit: the kit itself passes the checker", not any(f"{p}.css" in l or f"{p}{s}" in l for p in PARTS for s in ("\\", "/") for l in r.stdout.split("files checked")[0].splitlines()))

# what Codex gets when it finishes (default mode; every call is a new session, so nothing counts as already sent)
_calls = iter(range(10**6))
def finish(d):
    (d / ".negoptim-codex-standards.json").write_text('{"aiReview": "off"}'); (d / ".negoptim-codex" / "at-finish.json").unlink(missing_ok=True)
    return gate(d, "stop", {"session_id": f"ui-{next(_calls)}"})
d = lwc_repo("", '<template>\n    <table class="slds-table"></table>\n</template>\n')
r = finish(d)
check("ui: a new screen without the design is told to Codex when it finishes", "WARN [ui-kit]" in r.stdout)
check("ui: a warning never holds a deployment", gate(d, "pre", deploy).returncode == 0)
d = lwc_repo(KIT_CSS + ".own {\n    color: #123456;\n}\n" + (KITDIR.parent / "negoptimLoader.css").read_text(encoding="utf-8"), '<template>\n    <table class="slds-table"></table>\n    <p class="ui-title ui-fancy own"></p>\n</template>\n')
for _p in PARTS: shutil.copytree(KITDIR / _p, d / D / "lwc" / _p)
r = finish(d)
check("ui: a plain table and an invented class are reported, a kit class is not", "[ui-table]" in r.stdout and "ui-fancy is not a class" in r.stdout and "ui-title is not" not in r.stdout)
(d / ".negoptim-codex-standards.json").write_text('{"enforcement": "block", "aiReview": "off", "rules": {"ui-*": "error", "ui-class": "warn"}}')
r = gate(d, "pre", deploy)
check("design: \"ui-*\": \"error\" holds a deployment, and a rule named by itself wins", r.returncode == 2 and "ERROR [ui-table]" in r.stderr and "WARN [ui-class]" in r.stderr)
r = finish(d)
check("ui: a color typed by hand is reported, the approved loader is not", r.stdout.count("[ui-color]") == 1 and "#123456" in r.stdout)
d = project([(D + "lwc/oldScreen/oldScreen.html", '<template>\n    <table class="slds-table"></table>\n</template>\n')], commit=True); gate(d, "start", {})
old = d / D / "lwc/oldScreen/oldScreen.html"; old.write_text(old.read_text().replace("</template>", "    <p>{total}</p>\n</template>"))
r = finish(d)
check("ui: an existing screen keeps its look", "[ui-" not in r.stdout)
_known = set(_re.findall(r"\.(ui-[a-z0-9-]+)", KIT_ALL()))
_base = rd("negoptim-codex-lwc/SKILL.md").split("<!-- ui-design -->")[1].split("<!-- /ui-design -->")[0]
_design = _base + rd("negoptim-codex-line-validation/SKILL.md").split("## Company rules")[0] + rd("negoptim-codex-line-validation/SKILL.md").split("### 1. What can be filled in")[1]
check("split: the ULiT base does not hold the line validation rules, and points to their skill", "negoptim-codex-line-validation" in _base and not any(w in _base for w in ("ui-legend", "ui-action-bar", "ui-row-ok", "ui-level-late")))
check("split: the added skill never changes the base", "`negoptim-codex-lwc` wins" in rd("negoptim-codex-line-validation/SKILL.md"))
_used = set(_re.findall(r"(?<![\w-])ui-[a-z0-9]+(?:-[a-z0-9]+)*(?![\w-]|/)", _re.sub(r"\[ui-\w+\]", "", _design)))
check("ui: every class named in the skill exists in the kit", not (_used - _known)); print("     unknown:", sorted(_used - _known))
_vars = KIT_ALL()
check("ui: every kit variable used is defined", set(_re.findall(r"var\((--ui-[\w-]+)", _vars)) <= set(_re.findall(r"(--ui-[\w-]+):", _vars)))
check("ui: every helper function named in the skill exists", all(f"const {f} =" in (KITDIR / "negoptimUiHelper" / "negoptimUiHelper.js").read_text(encoding="utf-8") for f in _re.findall(r"`(build\w+|format\w+|toggle\w+|matches\w+|change\w+|selectionLabel|isSelected|sumOrNull)", _design)))

# gaps found by the rules screen rebuild (1.17.1)
_js = "import { LightningElement } from 'lwc';\nexport default class NewScreen extends LightningElement {\n    get rows() {\n        return this.list.map(entry => ({\n            topic: entry.topicId ? entry.topicName : '',\n            person: entry.person\n        }));\n    }\n    fieldClass(error) {\n        return %s ? 'ui-field ui-field-warn' : 'ui-field';\n    }\n}\n"
_html = '<template>\n    <div class="ui-kpis"><div class="ui-kpi">%s<div class="ui-kpi-label">{a}</div><div class="ui-kpi-value">{b}</div></div></div>\n    <lightning-input class={cls} label="x" required></lightning-input>\n    <table class="ui-table"><tbody><tr><td>%s</td><td>{row.person}</td></tr></tbody></table>\n    <details><summary>%s{row.count}</summary></details>\n</template>\n'
_new = ("[ui-kpi]", "blank when topic is empty", "as soon as the form opens", "nothing shows that this opens")
r = finish(lwc_repo(KIT_CSS, _html % ("", "{row.topic}", ""), _js % "error")).stdout
for x in _new: check(f"1.17.1: reported: {x}", r.count(x) == 1)
check("1.17.1: a cell that always has a value is not reported", "blank when person" not in r)
r = finish(lwc_repo(KIT_CSS, _html % ('<span class="ui-kpi-icon"></span>', '<span lwc:if={row.topic}>{row.topic}</span><span lwc:else class="ui-empty-value">—</span>', '<lightning-icon icon-name="utility:chevronright"></lightning-icon>'), _js % "isMissing || error")).stdout
check("1.17.1: the corrected screen has none of them", not any(x in r for x in _new)); print("     left:", [x for x in _new if x in r])

# 1.18.0: the kit has the values measured on the reference screen (Contract SellIn Approval, CPG AI, 2026-12-23)
_kit = KIT_ALL()
_rule = lambda sel: _kit.split("\n" + sel + " {")[1].split("}")[0]
for name, sel, want in (("text near-black", ":host", "--ui-text: #181818"), ("cell text near-black", ":host", "--ui-text-cell: #181818"), ("column titles dark grey", ":host", "--ui-text-head: #444444"), ("column titles 13px", ".ui-table th", "font-size: var(--ui-size-base)"),
    ("card padding 8px", ".ui-page", "padding: 0.5rem;"), ("KPI caption, Toolkit layout", ".ui-kpi-label", "font-size: 0.8rem"), ("KPI caption color", ".ui-kpi-label", "var(--ui-text-muted)"), ("KPI dash, Toolkit layout", ".ui-kpi-label::after", "width: 1.5rem"), ("KPI value, Toolkit layout", ".ui-kpi-value", "font-size: 1.6rem"), ("badge 13px", ".ui-badge", "font-size: var(--ui-size-table)"), ("badge padding", ".ui-badge", "padding: 0.15rem 0.6rem"),
    ("button text regular", ".ui-button", "font-weight: 400"), ("count on group rows translucent", ".ui-level-info", "rgba(255, 255, 255, 0.16)"), ("titles stay visible", ".ui-table thead", "position: sticky; top: 0"), ("table scrolls in its frame", ".ui-scroll", "max-height"), ("empty message plain", ".ui-empty", "text-align: center")):
    check(f"reference look: {name}", want in _rule(sel))
check("reference look: the empty message has no dashed box", "dashed" not in _rule(".ui-empty"))
check("ui: a table without grid settings in the ticket is said in the summary", "say so in your summary" in _base)
r = finish(lwc_repo(KIT_CSS, '<template>\n    <lightning-input class="ui-field" label={labels.LBL_Name_Required}></lightning-input>\n    <table class="ui-table"><tbody><tr><td><div lwc:if={a}>x</div></td><td><b lwc:if={a}>x</b><i lwc:else>y</i></td></tr></tbody></table>\n</template>\n')).stdout
check("ui: a field required only in its label must be highlighted too", "a required empty field gets the class" in r)
check("ui: a conditional cell without lwc:else is reported once", r.count("blank when its condition is false") == 1)
d = lwc_repo(KIT_CSS, '<template>\n    <table class="slds-table ui-table"></table>\n</template>\n')
check("grid note: the check run by Codex reminds it", "NOTE tables of newScreen" in run(d).stdout)
check("grid note: not in the message when Codex finishes", "NOTE tables" not in finish(d).stdout)

# grid settings (2026-12-23): such a component keeps the grid's own template and styles
check("grid: the LWC skill uses grid settings only when asked, and points to their skill", "only when the user wants them for this table" in _design and "`negoptim-codex-grid-settings` first" in _design)
for src, warned in (("c/gridSettingsPlugin", True), ("Negoptim/gridSettingsPlugin", True), ("c/otherPlugin", True)):
    d = lwc_repo("", '<template>\n    <table class="slds-table"></table>\n</template>\n', f"import gridSettingsPlugin from '{src}';\nexport default class NewScreen extends gridSettingsPlugin {{}}\n")
    check(f"grid: design checks {'apply to' if warned else 'leave alone'} a component built on {src}", ("[ui-kit]" in finish(d).stdout) == warned)

_grid = lambda tag, more="": run(lwc_repo(KIT_CSS, f"<template>\n    {tag}\n{more}</template>\n")).stdout
r = _grid('<Negoptim-grid-settings-plugin class="ui-card" lwc:if={isOpen} template-name="InvoicesToDeduct" is-read-only allow-filter show-sub-total number-fixed-columns="1"></Negoptim-grid-settings-plugin>')
check("grid: the real options are accepted", "lwh-grid" not in r)
check("grid: the same tag inside negOptim (c-) is accepted", "lwh-grid" not in _grid('<c-grid-settings-plugin template-name={template} record-id={recordId}></c-grid-settings-plugin>'))
r = _grid('<Negoptim-grid-settings-plugin\n        template-name="InvoicesToDeduct"\n        object-api-name="Negoptim__Invoice__c"\n        onsettingsload={handleLoad}></Negoptim-grid-settings-plugin>', '    <table class="slds-table"></table>\n')
check("grid: invented options and events are one error", r.count("ERROR [lwh-grid]") == 1 and "has no object-api-name, onsettingsload" in r)
check("grid: an own table beside it is a warning", r.count("WARN [lwh-grid]") == 1)
check("grid: another table of the screen (ui-table) is not reported", "lwh-grid" not in _grid('<Negoptim-grid-settings-plugin template-name="A"></Negoptim-grid-settings-plugin>', '    <table class="slds-table slds-no-row-hover ui-table"></table>\n'))
check("grid: a missing template is an error", "without template-name" in _grid("<Negoptim-grid-settings-plugin></Negoptim-grid-settings-plugin>"))
check("grid: a commented tag is not checked", "lwh-grid" not in _grid("<!-- <Negoptim-grid-settings-plugin foo></Negoptim-grid-settings-plugin> -->"))
_gs = rd("negoptim-codex-grid-settings/SKILL.md")
for name, words in (("redraw is the default", ["Redraw it in the ULiT layout (default)"]), ("keep the template", ["keep the template, its look or the standard grid"]), ("new template asks for the object", ["New: which **object**", "Existing template or a new one?"]),
    ("no mention, a standard table", ["Does not mention Grid Settings", "The tables do not use grid settings"]), ("asks once", ["in one go"]), ("version limit", ["2.77 or later", "2.73 or earlier", "grid-org.mjs"]), ("never invents", ["Never invent a template name"]), ("pale badge colors in a new template", ["Picklist colors are **pale**", "#C9E7C4", "#FDCFCB"]), ("the real options", ["is-read-only allow-filter show-sub-total", "`number-fixed-columns`"])):
    check(f"grid skill: {name}", all(w in _gs for w in words))
check("grid-org: in the plugin, refuses a name that is not an alias", "Usage" in subprocess.run(["node", str(PLUGIN / "scripts" / "grid-org.mjs"), "x;y"], capture_output=True, text=True, encoding="utf-8").stdout)
_bx = lambda tag: run(lwc_repo(KIT_CSS, "<template>\n    " + tag + "\n</template>\n", "import { LightningElement } from 'lwc';\nexport default class NewScreen extends LightningElement {}\n")).stdout
check("boxes: a Toolkit field without render is an error", "ERROR [ui-kpi]" in _bx('<nToolkit-indicators-box record-id={recordId} field1="A__c" render1 field2="B__c"></nToolkit-indicators-box>') and "add render2" in _bx('<nToolkit-indicators-box record-id={recordId} field1="A__c" render1 field2="B__c"></nToolkit-indicators-box>'))
check("boxes: a complete Toolkit box passes", "indicatorsBox does not show" not in _bx('<nToolkit-indicators-box record-id={recordId} field1="A__c" render1></nToolkit-indicators-box>'))
check("boxes: aggregateBoxes is a warning", "WARN [ui-kpi]" in _bx("<nToolkit-aggregate-boxes></nToolkit-aggregate-boxes>"))
_tk = rd("negoptim-codex-toolkit/SKILL.md")
check("toolkit skill: every case has an answer", all(w in _tk for w in ("The user asks for custom boxes, or not to use the Toolkit", "The user asks for the Toolkit, it is installed with the older layout", "The user asks for the Toolkit, it is not installed", "cannot receive a value", "in one go", "ui-kpi-review", "do not guess them")))
check("toolkit skill: the LWC skill and the grid skill point to it", "`negoptim-codex-toolkit`" in rd("negoptim-codex-lwc/SKILL.md") and "`negoptim-codex-toolkit`" in rd("negoptim-codex-grid-settings/SKILL.md") and (PLUGIN / "scripts" / "boxes-org.mjs").exists())
# our own boxes have one layout
BOX = '<div class="ui-kpis">\n<div class="ui-kpi"><span class="ui-kpi-icon"><lightning-icon icon-name="utility:money" size="large"></lightning-icon></span><div class="ui-kpi-label">{a}</div><div class="ui-kpi-value">{b}</div></div>\n</div>'
check("boxes: the standard markup passes", "[ui-kpi]" not in _bx(BOX) and "[ui-class]" not in _bx(BOX))
for what, tag, msg in (("an own box", '<div class="kpi-card"><p>{a}</p></div>', "has the standard layout"), ("a box outside ui-kpis", BOX.replace('<div class="ui-kpis">', '<div class="own">'), "inside <div class"), ("a box without its value", BOX.replace('<div class="ui-kpi-value">{b}</div>', ''), "no ui-kpi-value"), ("a small icon", BOX.replace("large", "x-small"), 'size="large"'), ("our classes around a Toolkit box", '<div class="ui-kpi"><nToolkit-indicators-box record-id={recordId} field1="A__c" render1></nToolkit-indicators-box></div>', "its own layout")):
    check(f"boxes: {what} is reported", msg in _bx(tag))

TABLE = '<div class="ui-scroll"><table class="slds-table ui-table"><tbody><tr><td class="ui-sticky">{a}</td></tr></tbody></table></div>'
TKBOX = '<nToolkit-indicators-box record-id={recordId} field1="A__c" render1></nToolkit-indicators-box>'
GTAG = '<c-grid-settings-plugin template-name="A"></c-grid-settings-plugin>'
check("toolkit: a setting that does not exist is reported, a real one is not", "has no label1" in _bx(TKBOX.replace(" render1", ' render1 label1="x" background-color1="#007E75"')) and "background-color1" not in _bx(TKBOX.replace(" render1", ' render1 label1="x" background-color1="#007E75"')) and "indicatorsBox has no" not in _bx(TKBOX.replace("<nToolkit-indicators-box ", '<nToolkit-indicators-box lwc:if={open} class="own" icon-name1="utility:money" less-thancolor1="#D92D20" ')))
check("toolkit: two kinds of boxes in one row are reported", "use one kind" in _bx("<div>" + TKBOX + BOX + "</div>") and "use one kind" not in _bx("<div>" + TKBOX + "</div><div>" + BOX + "</div>"))
d = lwc_repo(KIT_CSS + "nToolkit-indicators-box {\n    color: red;\n}\n", f"<template>\n    {TKBOX}\n</template>\n")
check("toolkit: own CSS for a Toolkit component is reported", "our CSS cannot change a Toolkit component" in run(d).stdout)

# HTML first, report only: the detector finds planted repeats and says nothing about real own styles
_card = _rule(".ui-card").strip(); _page = _rule(".ui-title").strip()
_rep = lambda css, html="": json.loads(subprocess.run(["node", "--input-type=module", "-e", f"import {{repeatedStyles,missingClasses}} from {json.dumps((S / 'html-first.mjs').as_uri())};console.log(JSON.stringify([repeatedStyles({json.dumps(KIT_CSS + css)}).map(x=>x.kind+' '+x.like),missingClasses({json.dumps(html)}).map(x=>x.cls)]))"], capture_output=True, text=True, encoding="utf-8").stdout)
check("html first: a style copied under another name is found", _rep(".my-card { " + _card + " }")[0] == ["same style .ui-card"] and _rep(".my-title {\n" + _page.replace("; ", ";\n") + "\n}")[0] == ["same style .ui-title"])
check("html first: a class of the shared styles written again is found", _rep(".ui-card { margin: 0; padding: 0; }")[0] == ["same name .ui-card"])
check("html first: own styles that the library does not have are left alone", _rep(".amount-column { width: 9rem; }\n.map { display: grid; grid-template-columns: 1fr 3fr; height: 30rem; }\n.loader { width: 50px; height: 50px; }")[0] == [])
check("html first: a plain table and field get their class, a checkbox, a Toolkit box and a grid tag none", _rep("", "<template><table></table><lightning-input label={a}></lightning-input><lightning-input type=\"checkbox\"></lightning-input>" + TKBOX + GTAG + "</template>")[1] == ["slds-table slds-no-row-hover ui-table", "ui-field"])

# reuse first: a new class that copies an existing one word for word (1.21.0)
ROWS = ".info-row {\n    display: flex;\n    gap: 0.5rem;\n    padding: 0.25rem;\n    color: #333333;\n}\n"
def edited(css, more, html='<div class="info-row">{a}</div>'):
    d = project([(D + "lwc/oldScreen/oldScreen.html", f"<template>\n    {html}\n</template>\n"), (D + "lwc/oldScreen/oldScreen.css", css)], commit=True); gate(d, "start", {})
    p = d / D / "lwc/oldScreen/oldScreen.css"; p.write_text(p.read_text() + more, newline="\n"); return d
copy = lambda name, body="display: flex; gap: 0.5rem; padding: 0.25rem; color: #333333;": f".{name} {{ {body} }}\n"
r = finish(edited(ROWS, copy("detail-row"))).stdout
check("reuse: a copy of a class of the same component goes back to Codex, once, on the new class", r.count("[ui-reuse]") == 1 and ".detail-row is the same as .info-row" in r and "this component already has" in r)
check("reuse: the order of the lines and the spacing do not matter", "[ui-reuse]" in finish(edited(ROWS, copy("detail-row", "color:#333333;padding:0.25rem;  gap:0.5rem; display:flex"))).stdout)
for what, more in (("a class with one other value", copy("detail-row", "display: flex; gap: 1rem; padding: 0.25rem; color: #333333;")), ("a class with one more line", copy("detail-row", "display: flex; gap: 0.5rem; padding: 0.25rem; color: #333333; width: 50%;")), ("a short class", ""), ("a state of a class", ".detail-row:hover { display: flex; gap: 0.5rem; padding: 0.25rem; color: #333333; }\n"), ("a class for small screens", "@media (max-width: 40rem) {\n    " + copy("detail-row") + "}\n"), ("a class that has a second rule", copy("detail-row") + ".detail-row { width: 50%; }\n"), ("the approved loader", (KITDIR.parent / "negoptimLoader.css").read_text(encoding="utf-8"))):
    base_css = ROWS if what != "a short class" else ".info-row {\n    display: flex;\n    gap: 0.5rem;\n    padding: 0.25rem;\n}\n"
    r = finish(edited(base_css, more or copy("detail-row", "display: flex; gap: 0.5rem; padding: 0.25rem;"))).stdout
    check(f"reuse: {what} is not reported", "[ui-reuse]" not in r)
check("reuse: two names in one rule are not copies", "[ui-reuse]" not in finish(edited(".a-row {\n    margin: 0;\n}\n", ".b-row, .c-row { display: flex; gap: 0.5rem; padding: 0.25rem; color: #333333; }\n")).stdout)
check("reuse: copies that were there before are not reported", "[ui-reuse]" not in finish(edited(ROWS + copy("detail-row"), ".wide { width: 100%; }\n")).stdout)
r = finish(lwc_repo(KIT_CSS + ".my-card { " + _card + " }\n", f'<template>\n    {TABLE}<div class="my-card">{{a}}</div>\n</template>\n')).stdout
check("reuse: a copy of a shared class is reported with its name", ".my-card is the same as .ui-card, which the shared styles already have" in r)
check("reuse: it never holds a deployment", gate(edited(ROWS, copy("detail-row")), "pre", deploy).returncode == 0)

# reuse first, JavaScript and Apex: exact copies only
JS0 = "import { labels } from './properties';\nexport default class OldScreen extends LightningElement {\n    rows = [];\n\n    buildTotal(rows) {\n        const kept = rows.filter(row => row.isActive);\n        const total = kept.reduce((sum, row) => sum + row.amount, 0);\n        return `${total} { ${labels.LBL_A}`;\n    }\n"
def js_edit(more, extra=()):
    d = project([(D + "lwc/oldScreen/oldScreen.html", "<template></template>\n"), (D + "lwc/oldScreen/oldScreen.js", JS0 + "}\n"), *extra], commit=True); gate(d, "start", {})
    (d / D / "lwc/oldScreen/oldScreen.js").write_text(JS0 + more + "}\n", newline="\n"); return d
def js_copy(name="sumActive", start="row.isActive", args="rows"):
    return f"\n    {name}({args}) {{\n        // the active rows only\n        const kept = rows.filter(row => {start});\n        const total = kept.reduce((sum, row) => sum + row.amount, 0);\n\n        return `${{total}} {{ ${{labels.LBL_A}}`;\n    }}\n"
r = finish(js_edit(js_copy())).stdout
check("reuse js: a copied method goes back to Codex, once, on the new method", r.count("[lwj-reuse]") == 1 and "sumActive() repeats buildTotal() of this file" in r)
for what, more in (("a method with another condition", js_copy(start="row.isOpen")), ("a method with other parameters", js_copy(args="rows, unit")), ("two short methods", "\n    handleA() {\n        this.isLoading = false;\n    }\n\n    handleB() {\n        this.isLoading = false;\n    }\n"), ("a call of the existing method", "\n    get totalText() {\n        const text = this.buildTotal(this.rows);\n        return text ? text : labels.LBL_Not_Filled_In_Yet_For_This_Record;\n    }\n")):
    check(f"reuse js: {what} is not reported", "[lwj-reuse]" not in finish(js_edit(more)).stdout)
_two = js_copy("buildTotal").rstrip("\n")
check("reuse js: the same function name in two classes of one file is not reported", "[lwj-reuse]" not in finish(js_edit("}\n\nclass Row {" + _two + "\n")).stdout)
helper = "const sumActive = (rows) => {\n    const kept = rows.filter(row => row.isOpen);\n    const total = kept.reduce((sum, row) => sum + row.amount, 0);\n    return `${total} { ${labels.LBL_A}`;\n};\nexport { sumActive };\n"
r = finish(js_edit(js_copy("sumOpen", "row.isOpen"), [(D + "lwc/appHelper/appHelper.js", helper)])).stdout
check("reuse js: a copy of a function of c/appHelper is reported with its name", "sumOpen() repeats sumActive() of c/appHelper" in r)
AP0 = "    public static Integer countOpen(List<Account> accounts) {\n        Integer total = 0;\n        for (Account item : accounts) {\n            total += item.NumberOfEmployees;\n        }\n        return total;\n    }\n"
def ap_edit(more, name="OldController"):
    p, before = cls(AP0, name); d = project([(p, before)], commit=True); gate(d, "start", {}); (d / p).write_text(cls(AP0 + more, name)[1], newline="\n"); return d
r = finish(ap_edit("\n" + AP0.replace("countOpen", "sumStaff").replace("        Integer total = 0;", "        // start\n        integer total=0;"))).stdout
check("reuse apex: a copied method goes back to Codex, once, on the new method", r.count("[apx-reuse]") == 1 and "sumStaff() repeats countOpen() of this class" in r)
check("reuse apex: other logic, or an overload for another type, is not reported", "[apx-reuse]" not in finish(ap_edit("\n" + AP0.replace("countOpen", "countAll").replace("+=", "-="))).stdout and "[apx-reuse]" not in finish(ap_edit("\n" + AP0.replace("List<Account>", "Set<Account>"))).stdout)
check("reuse js and apex: they never hold a deployment", gate(js_edit(js_copy()), "pre", deploy).returncode == 0 and gate(ap_edit("\n" + AP0.replace("countOpen", "sumStaff")), "pre", deploy).returncode == 0)
check("reuse: the LWC skill gives the order", "the component's own classes, then `ui-*` (new screens start here), then `slds-*`" in rd("negoptim-codex-lwc/SKILL.md"))

# the shared styles in parts, and their imports set from the classes used (1.20.0)
def css_of(d, name="newScreen"): return (d / D / "lwc" / name / f"{name}.css").read_text(encoding="utf-8")
def imports(d, name="newScreen"): return _re.findall(r"@import 'c/(\w+)';", css_of(d, name))
def has_mod(d, m): return (d / D / "lwc" / m / f"{m}.css").exists()
FILTER = '<div class="ui-filters"><div class="ui-filter"></div></div>'
_one = _re.findall(r"^\.(ui-[\w-]+) \{", KIT_ALL(), _re.M)
check("kit: no rule is in two parts", len([l for l in KIT_ALL().splitlines() if l.startswith(".ui-")]) == len({l for l in KIT_ALL().splitlines() if l.startswith(".ui-")}))
for what, html, js, want in (("a title", '<p class="ui-title">{a}</p>', "", ["Base"]), ("a table", TABLE, "", ["Base", "Table"]), ("filters", FILTER, "", ["Base", "Form"]), ("boxes", BOX, "", ["Base", "Box"]), ("everything", TABLE + FILTER + BOX, "", ["Base", "Table", "Form", "Box"]),
    ("a class named in the code", '<p class={c}>{a}</p>', "    c = 'ui-field ui-field-warn';\n", ["Base", "Form"]), ("a class name built in the code", '<p class={c}>{a}</p>', "    get c() {\n        return `ui-kpi-${this.kind}`;\n    }\n", ["Base", "Box"]), ("classes given by the helper", '<p class={c}>{a}</p>', "    c = buildColumns([]);\n", ["Base", "Table"]), ("a class in a comment only", '<!-- ui-kpi --><p class="ui-title">{a}</p>', "", ["Base"])):
    for start in ("", KIT_CSS, "@import 'c/negoptimUi';\n"):
        d = lwc_repo(start + ".own {\n    margin: 0;\n}\n", f"<template>\n    {html}\n</template>\n", "import { LightningElement } from 'lwc';\nexport default class NewScreen extends LightningElement {\n" + js + "}\n"); finish(d)
        check(f"kit imports: {what}, starting from {start.count('import')} import(s)", imports(d) == ["negoptimUi" + w for w in want] and css_of(d).startswith("@import") and css_of(d).count(".own {") == 1 and all(has_mod(d, "negoptimUi" + w) == (w in want) for w in ("Base", "Table", "Form", "Box")))
before = css_of(d); finish(d); check("kit imports: a second time changes nothing", css_of(d) == before)
d = lwc_repo("", f"<template>\n    {BOX}\n</template>\n"); (d / D / "lwc/newScreen/newScreen.css").unlink(); finish(d)
check("kit imports: a component without a css file gets one", imports(d) == ["negoptimUiBase", "negoptimUiBox"])
d = lwc_repo("", f"<template>\n    {TABLE}\n</template>\n"); (d / ".negoptim-codex-standards.json").write_text('{"aiReview": "off"}'); r = gate(d, "pre", deploy)
check("kit imports: before a deployment they are set, and the deployment is asked again with the new modules", r.returncode == 2 and "Nothing is wrong with your code" in r.stderr and "negoptimUiTable" in r.stderr and imports(d) == ["negoptimUiBase", "negoptimUiTable"])
check("kit imports: the second try passes", gate(d, "pre", deploy).returncode == 0)
def old_screen(css, html, mods=()):
    files = [(D + "lwc/oldScreen/oldScreen.html", f"<template>\n    {html}\n</template>\n"), (D + "lwc/oldScreen/oldScreen.css", css)] + [(D + f"lwc/{m}/{m}.css", c) for m, c in mods]
    d = project(files, commit=True); gate(d, "start", {}); p = d / D / "lwc/oldScreen/oldScreen.html"; p.write_text(p.read_text().replace("</template>", "    <p>{total}</p>\n</template>")); return d
d = old_screen("@import 'c/negoptimUi';\n", TABLE, [("negoptimUi", "/* negOptim UI kit: the ULiT look */\n.ui-table { width: 100%; }\n.ui-scroll { overflow: auto; }\n.ui-sticky { left: 0; }\n")]); r = finish(d)
check("kit imports: a screen that already had the one-file kit keeps it", css_of(d, "oldScreen") == "@import 'c/negoptimUi';\n" and not has_mod(d, "negoptimUiBase") and "[css-kit]" not in r.stdout)
d = old_screen(".ui-table { width: 50%; }\n.ui-scroll { overflow: auto; }\n.ui-sticky { left: 0; }\n", TABLE); finish(d)
check("kit imports: an old screen with its own classes of the same name is left alone", css_of(d, "oldScreen").startswith(".ui-table") and not has_mod(d, "negoptimUiBase"))
d = lwc_repo("@import 'c/negoptimUiBase';\n@import 'c/negoptimUiForm';\n", f"<template>\n    {TABLE}\n</template>\n"); r = run(d).stdout
check("kit imports: the checker alone reports a missing part (error) and an unused one (warning)", "ERROR [css-kit]" in r and "add @import 'c/negoptimUiTable'" in r and "c/negoptimUiForm is imported, but no class of it is used" in r)
_sub = lambda body: run(lwc_repo(KIT_CSS, '<template>\n    <div class="ui-page"><table class="slds-table slds-no-row-hover ui-table"></table></div>\n</template>\n', "import GridSettingsPlugin from 'Negoptim/gridSettingsPlugin';\nexport default class NewScreen extends GridSettingsPlugin {\n" + body + "}\n")).stdout
r = _sub("    connectedCallback() {\n        this.templateName = 'A';\n    }\n    get columns() {\n        return this.displayedFields.filter(f => !f.isHidden);\n    }\n")
check("grid redraw: connectedCallback without super is an error", r.count("ERROR [lwh-grid]") == 1 and "super.connectedCallback()" in r)
check("grid redraw: columns read without a guard are a warning", r.count("WARN [lwh-grid]") == 1)
r = _sub("    connectedCallback() {\n        this.templateName = 'A';\n        super.connectedCallback();\n    }\n    get columns() {\n        return (this.displayedFields || []).filter(f => !f.isHidden);\n    }\n")
check("grid redraw: the pattern of the skill passes, and is not said to be without grid settings", "lwh-grid" not in r and "NOTE tables" not in r)

# found with real invoices and labels in an org (2026-12-27)
_tpl = lambda cols, name="Mine": run(project([(D + f"customMetadata/Negoptim__Grid_Settings.{name}.md-meta.xml", f'<CustomMetadata>\n    <values>\n        <field>Negoptim__Columns__c</field>\n        <value xsi:type="xsd:string">{cols}</value>\n    </values>\n</CustomMetadata>\n')])).stdout
check("grid template: a color outside the ULiT list is a warning, once, with its line", _tpl('[{"headerStyle": {"bgColor": "#ff0000", "color": "#fff"}}, {"picklistColorsMap": {"Paid": "#FF0000"}}]').count("WARN [ui-color]") == 1 and "xml:4 #FF0000 in the template" in _tpl('[{"headerStyle": {"bgColor": "#ff0000"}}]'))
check("grid template: every color the skill names passes, also written as entities", all(c in _gs for c in ("#D9ECEA", "#C9E7C4")) and "ui-color" not in _tpl("[&quot;" + "&quot;,&quot;".join(_re.findall(r"#[0-9A-F]{6}", _gs.split("### 6. New template")[1])) + "&quot;]"))
check("grid template: broken JSON is an error", "ERROR [lwh-grid]" in _tpl('[{"label": "A",}]'))
check("grid template: another custom metadata record is not checked", "ui-color" not in run(project([(D + "customMetadata/Foo.Bar.md-meta.xml", "<field>Negoptim__Columns__c</field><value>[\"#ff0000\"]</value>\n")])).stdout)
_lab = lambda n: run(project([(D + "labels/CustomLabels.labels-meta.xml", f"<fullName>{n}</fullName>\n")]))
check("labels: a very general name is a warning, a specific one is not", has(_lab("LBL_Status"), "WARN", "cfg-label") and _lab("LBL_Status").returncode == 0 and "cfg-label" not in _lab("LBL_InvoiceCheck_Status").stdout)
r = _sub("    connectedCallback() {\n        super.connectedCallback();\n    }\n    show(column, value) {\n        return column.isCurrency ? 1 : 2;\n    }\n")
check("grid redraw: isCurrency alone loses the sign", "WARN [ui-format]" in r and "AMOUNT_FIELDS" in r)
check("grid redraw: with the amount fields listed it passes", "AMOUNT_FIELDS in properties" not in _sub("    connectedCallback() {\n        super.connectedCallback();\n    }\n    show(column, value) {\n        return column.isCurrency || AMOUNT_FIELDS.includes(column.fieldName) ? 1 : 2;\n    }\n") and "AMOUNT_FIELDS in properties" not in _sub("    connectedCallback() {\n        super.connectedCallback();\n    }\n    show(column) {\n        return column.isCurrency || column.showInTotal ? 1 : 2;\n    }\n"))
check("grid skill: only the object and the columns are mandatory for a new template", all(w in _gs for w in ("ask only for what is mandatory", "| Grouping, totals | None |", "| Header | Always", "| Filters | On up to 3 picklist columns", "| Number of rows | Always", "| Actions (New, Edit, Delete, Export, search) | None", "Amount columns: suggest boxes in the question", "never count the rows of the page", "| Editing | Read only |", "`isCurrency` is false")))

# rules moved from the AI review to the checker (1.17.0)
d = lwc_repo("", "<template></template>\n", "import { LightningElement, wire } from 'lwc';\nimport Decimal from 'decimal.js';\nimport { getRecord } from 'lightning/uiRecordApi';\nimport { showNotification } from 'c/appHelper';\nimport X from '@salesforce/apex/A.b';\nexport default class NewScreen extends LightningElement {\n    @wire(getRecord, { recordId: '$recordId', fields: [X] })\n    wiredRecord({ data }) {\n        this.data = data;\n    }\n}\n")
r = run(d, "--changed")
check("checker: a library imported as a module is an error, platform modules are not", r.stdout.count("[lwj-res]") == 1 and "decimal.js" in r.stdout)
check("checker: a wired function not named get... is a warning", "WARN [lwj-wirefn]" in r.stdout)
r = run(project([cls("    @AuraEnabled\n    public String loadIt(Id a) { return null; }\n    @AuraEnabled public String name;\n    @AuraEnabled public Integer total { get; set; }\n    @AuraEnabled(cacheable=true)\n    public static String ok() { return null; }")]))
check("checker: an @AuraEnabled method must be static, a property may not be", r.stdout.count("[apx-aura]") == 1)
print(f"{len(failures)} failures"); sys.exit(1 if failures else 0)
