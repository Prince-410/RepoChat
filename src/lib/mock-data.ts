export type Source = {
  path: string;
  lines: [number, number];
  description: string;
  confidence: number;
  snippet: string;
};

export type Answer = {
  intro: string;
  steps: string[];
  sources: Source[];
  example?: { title: string; source: Source };
  outro?: string;
};

export type Message =
  | { id: string; role: "user"; text: string; time: string }
  | { id: string; role: "assistant"; answer: Answer; time: string };

export const repositories = [
  { name: "pte-teaching-assistant", owner: "prince", branches: ["main", "develop", "feat/rag-v2"] },
  { name: "next.js", owner: "vercel", branches: ["canary", "main"] },
];

export const chatHistory = [
  { id: "c1", title: "How is authentication handled?", date: "Oct 17, 2026", group: "Today" },
  { id: "c2", title: "Explain the data flow", date: "Oct 16, 2026", group: "Yesterday" },
  { id: "c3", title: "Where is the model defined?", date: "Oct 15, 2026", group: "Earlier" },
  { id: "c4", title: "How does RAG work here?", date: "Oct 14, 2026", group: "Earlier" },
  { id: "c5", title: "Database schema explained", date: "Oct 13, 2026", group: "Earlier" },
];

const authSnippet = `@router.post("/login")
async def login(form_data: OAuth2PasswordRequestForm = Depends()):
    user = authenticate_user(form_data.username, form_data.password)
    if not user:
        raise HTTPException(status_code=401, detail="Invalid credentials")
    access_token = create_access_token(data={"sub": user.username})
    return {"access_token": access_token, "token_type": "bearer"}`;

export const authAnswer: Answer = {
  intro:
    "User authentication is implemented using JWT (JSON Web Tokens). Here's a summary of how it works:",
  steps: [
    "Users register or log in via endpoints in `auth.py`.",
    "Passwords are hashed using `bcrypt` before being stored.",
    "After a successful login, a JWT token is generated and returned to the user.",
    "Protected routes verify the token using a `Depends()` dependency.",
    "User information is stored in the `users` table using SQLModel.",
  ],
  sources: [
    {
      path: "app/api/v1/auth.py",
      lines: [12, 18],
      description: "Login, register and token generation logic",
      confidence: 0.94,
      snippet: authSnippet,
    },
    {
      path: "app/core/security.py",
      lines: [8, 14],
      description: "Password hashing and JWT utilities",
      confidence: 0.88,
      snippet: `pwd_context = CryptContext(schemes=["bcrypt"])

def verify_password(plain, hashed):
    return pwd_context.verify(plain, hashed)

def create_access_token(data: dict):
    return jwt.encode(data, SECRET_KEY, algorithm="HS256")`,
    },
    {
      path: "app/models/user.py",
      lines: [4, 9],
      description: "User database model (SQLModel)",
      confidence: 0.71,
      snippet: `class User(SQLModel, table=True):
    id: int = Field(primary_key=True)
    username: str = Field(index=True, unique=True)
    email: str
    hashed_password: str
    is_active: bool = True`,
    },
  ],
  example: {
    title: "Example: Login endpoint",
    source: {
      path: "app/api/v1/auth.py",
      lines: [12, 18],
      description: "",
      confidence: 0.94,
      snippet: authSnippet,
    },
  },
  outro: "To protect a new route, add `current_user: User = Depends(get_current_user)` to its signature.",
};

export const initialMessages: Message[] = [
  { id: "m1", role: "user", text: "How is user authentication implemented in this project?", time: "11:32 PM" },
  { id: "m2", role: "assistant", answer: authAnswer, time: "11:32 PM" },
];

export type TreeNode = { name: string; children?: TreeNode[] };
export const repoTree: TreeNode = {
  name: "pte-teaching-assistant",
  children: [
    {
      name: "app",
      children: [
        { name: "api", children: [{ name: "v1", children: [{ name: "auth.py" }, { name: "users.py" }, { name: "students.py" }] }] },
        { name: "core", children: [{ name: "security.py" }, { name: "config.py" }] },
        { name: "models", children: [{ name: "user.py" }] },
        { name: "services", children: [{ name: "grading.py" }] },
        { name: "routers", children: [{ name: "__init__.py" }] },
      ],
    },
    { name: "database", children: [{ name: "session.py" }] },
    { name: "rag", children: [{ name: "retriever.py" }, { name: "embed.py" }] },
    { name: "tests", children: [{ name: "test_auth.py" }] },
    { name: "main.py" },
    { name: "requirements.txt" },
  ],
};
